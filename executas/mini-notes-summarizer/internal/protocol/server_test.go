package protocol

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"strings"
	"sync"
	"testing"
	"time"
)

type protocolHarness struct {
	server *Server
	reader *bufio.Reader
	output *io.PipeWriter
	logs   *bytes.Buffer
}

func newProtocolHarness(t *testing.T) *protocolHarness {
	t.Helper()
	reader, writer := io.Pipe()
	logs := &bytes.Buffer{}
	server := NewServer(writer, log.New(logs, "", 0))
	t.Cleanup(func() {
		_ = writer.Close()
		_ = reader.Close()
	})
	return &protocolHarness{
		server: server,
		reader: bufio.NewReader(reader),
		output: writer,
		logs:   logs,
	}
}

func (h *protocolHarness) send(t *testing.T, value string) {
	t.Helper()
	frame := []byte(value)
	go h.server.HandleFrame(frame)
}

func (h *protocolHarness) read(t *testing.T) map[string]any {
	t.Helper()
	line, err := h.reader.ReadString('\n')
	if err != nil {
		t.Fatalf("read frame: %v", err)
	}
	var frame map[string]any
	if err := json.Unmarshal([]byte(line), &frame); err != nil {
		t.Fatalf("decode frame %q: %v", line, err)
	}
	return frame
}

func initializeV2(t *testing.T, harness *protocolHarness) {
	t.Helper()
	harness.send(t, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2.0"}}`)
	frame := harness.read(t)
	result := frame["result"].(map[string]any)
	if result["protocolVersion"] != "2.0" {
		t.Fatalf("protocolVersion = %#v", result["protocolVersion"])
	}
	capabilities := result["client_capabilities"].(map[string]any)
	if _, ok := capabilities["sampling"]; !ok {
		t.Fatalf("sampling capability missing: %#v", capabilities)
	}
}

func TestInitializeAndDescribe(t *testing.T) {
	harness := newProtocolHarness(t)
	initializeV2(t, harness)

	harness.send(t, `{"jsonrpc":"2.0","id":2,"method":"describe"}`)
	frame := harness.read(t)
	result := frame["result"].(map[string]any)
	if result["name"] != "tool-dev-mini-notes-summarizer" {
		t.Fatalf("unexpected manifest name: %#v", result["name"])
	}
	tools := result["tools"].([]any)
	parameters := tools[0].(map[string]any)["parameters"].([]any)
	if parameters[0].(map[string]any)["name"] != "notes" {
		t.Fatalf("unexpected parameters: %#v", parameters)
	}
}

func TestInvokeCompletesFromSamplingResponse(t *testing.T) {
	harness := newProtocolHarness(t)
	initializeV2(t, harness)

	harness.send(t, `{"jsonrpc":"2.0","id":10,"method":"invoke","params":{"tool":"summarize","arguments":{"notes":["First task","Second idea"]},"invoke_id":"invoke-10"}}`)
	reverse := harness.read(t)
	if reverse["method"] != samplingMethod {
		t.Fatalf("reverse method = %#v", reverse["method"])
	}
	params := reverse["params"].(map[string]any)
	metadata := params["metadata"].(map[string]any)
	if metadata["invoke_id"] != "invoke-10" {
		t.Fatalf("metadata = %#v", metadata)
	}
	messages := params["messages"].([]any)
	content := messages[0].(map[string]any)["content"].(map[string]any)
	prompt := content["text"].(string)
	if !strings.Contains(prompt, "First task") || !strings.Contains(prompt, "Second idea") {
		t.Fatalf("prompt is missing notes: %q", prompt)
	}

	reverseID := int64(reverse["id"].(float64))
	harness.send(t, fmt.Sprintf(`{"jsonrpc":"2.0","id":%d,"result":{"content":{"type":"text","text":"Fixture summary."},"model":"mock-model","stopReason":"endTurn"}}`, reverseID))
	invokeResponse := harness.read(t)
	result := invokeResponse["result"].(map[string]any)
	data := result["data"].(map[string]any)
	if data["summary"] != "Fixture summary." {
		t.Fatalf("summary = %#v", data["summary"])
	}
	if harness.server.PendingCount() != 0 {
		t.Fatalf("pending responses leaked: %d", harness.server.PendingCount())
	}
}

func TestSamplingErrorIsPropagated(t *testing.T) {
	harness := newProtocolHarness(t)
	initializeV2(t, harness)
	harness.send(t, `{"jsonrpc":"2.0","id":11,"method":"invoke","params":{"tool":"summarize","arguments":{"notes":["One"]},"invoke_id":"invoke-11"}}`)
	reverse := harness.read(t)
	reverseID := int64(reverse["id"].(float64))
	harness.send(t, fmt.Sprintf(`{"jsonrpc":"2.0","id":%d,"error":{"code":-32008,"message":"sampling disabled"}}`, reverseID))
	invokeResponse := harness.read(t)
	rpcError := invokeResponse["error"].(map[string]any)
	if rpcError["code"] != float64(-32008) {
		t.Fatalf("error = %#v", rpcError)
	}
}

func TestSamplingRequiresV2(t *testing.T) {
	harness := newProtocolHarness(t)
	harness.send(t, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"1.1"}}`)
	_ = harness.read(t)
	harness.send(t, `{"jsonrpc":"2.0","id":12,"method":"invoke","params":{"tool":"summarize","arguments":{"notes":["One"]},"invoke_id":"invoke-12"}}`)
	invokeResponse := harness.read(t)
	rpcError := invokeResponse["error"].(map[string]any)
	if rpcError["code"] != float64(-32008) {
		t.Fatalf("error = %#v", rpcError)
	}
}

func TestLegacyAppHarnessReachesSamplingWithoutInitialize(t *testing.T) {
	harness := newProtocolHarness(t)
	harness.send(t, `{"jsonrpc":"2.0","id":14,"method":"invoke","params":{"tool":"summarize","arguments":{"notes":["One"]},"context":{"invoke_id":"legacy-invoke-14"}}}`)

	reverse := harness.read(t)
	if reverse["method"] != samplingMethod {
		t.Fatalf("reverse method = %#v", reverse["method"])
	}
	params := reverse["params"].(map[string]any)
	metadata := params["metadata"].(map[string]any)
	if metadata["invoke_id"] != "legacy-invoke-14" {
		t.Fatalf("metadata = %#v", metadata)
	}

	reverseID := int64(reverse["id"].(float64))
	harness.send(t, fmt.Sprintf(`{"jsonrpc":"2.0","id":%d,"error":{"code":-32603,"message":"harness started with --no-llm"}}`, reverseID))
	invokeResponse := harness.read(t)
	rpcError := invokeResponse["error"].(map[string]any)
	if rpcError["code"] != float64(-32603) {
		t.Fatalf("error = %#v", rpcError)
	}
}

func TestSamplingTimeoutCleansPending(t *testing.T) {
	harness := newProtocolHarness(t)
	harness.server.samplingTimeout = 10 * time.Millisecond
	initializeV2(t, harness)
	harness.send(t, `{"jsonrpc":"2.0","id":13,"method":"invoke","params":{"tool":"summarize","arguments":{"notes":["One"]},"invoke_id":"invoke-13"}}`)
	_ = harness.read(t)
	invokeResponse := harness.read(t)
	rpcError := invokeResponse["error"].(map[string]any)
	if !strings.Contains(rpcError["message"].(string), "timed out") {
		t.Fatalf("error = %#v", rpcError)
	}
	if harness.server.PendingCount() != 0 {
		t.Fatalf("pending responses leaked: %d", harness.server.PendingCount())
	}
}

func TestFrameWriterKeepsConcurrentFramesWhole(t *testing.T) {
	var output bytes.Buffer
	writer := NewFrameWriter(&output)
	var group sync.WaitGroup
	for index := 0; index < 100; index++ {
		group.Add(1)
		go func(id int) {
			defer group.Done()
			if err := writer.Write(map[string]any{"jsonrpc": "2.0", "id": id, "result": map[string]any{}}); err != nil {
				t.Errorf("write frame: %v", err)
			}
		}(index)
	}
	group.Wait()

	scanner := bufio.NewScanner(&output)
	count := 0
	for scanner.Scan() {
		count++
		var frame map[string]any
		if err := json.Unmarshal(scanner.Bytes(), &frame); err != nil {
			t.Fatalf("invalid frame %q: %v", scanner.Text(), err)
		}
	}
	if count != 100 {
		t.Fatalf("frame count = %d, want 100", count)
	}
}
