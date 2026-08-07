package protocol

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"example.com/anna-mini-notes-summarizer/internal/contract"
	"example.com/anna-mini-notes-summarizer/internal/summarizer"
)

const (
	protocolV2     = "2.0"
	samplingMethod = "sampling/createMessage"
	samplingWait   = 60 * time.Second
)

type Server struct {
	writer  *FrameWriter
	logger  *log.Logger
	pending *PendingManager
	nextID  atomic.Int64

	stateMu         sync.RWMutex
	protocolVersion string
	samplingTimeout time.Duration
	shutdownOnce    sync.Once
	shutdown        chan struct{}
}

func NewServer(output io.Writer, logger *log.Logger) *Server {
	server := &Server{
		writer:          NewFrameWriter(output),
		logger:          logger,
		pending:         NewPendingManager(),
		samplingTimeout: samplingWait,
		shutdown:        make(chan struct{}),
	}
	server.nextID.Store(1000)
	return server
}

func (s *Server) Serve(ctx context.Context, input io.Reader) error {
	lines := make(chan []byte)
	scanErrors := make(chan error, 1)

	go func() {
		defer close(lines)
		scanner := bufio.NewScanner(input)
		scanner.Buffer(make([]byte, 64*1024), 16*1024*1024)
		for scanner.Scan() {
			line := append([]byte(nil), scanner.Bytes()...)
			if len(strings.TrimSpace(string(line))) == 0 {
				continue
			}
			select {
			case lines <- line:
			case <-ctx.Done():
				return
			case <-s.shutdown:
				return
			}
		}
		scanErrors <- scanner.Err()
	}()

	for {
		select {
		case <-ctx.Done():
			s.stop(NewRPCError(-32800, "Server cancelled"))
			return ctx.Err()
		case <-s.shutdown:
			return nil
		case line, ok := <-lines:
			if !ok {
				select {
				case err := <-scanErrors:
					return err
				default:
					return nil
				}
			}
			s.HandleFrame(line)
		}
	}
}

func (s *Server) HandleFrame(line []byte) {
	var message Envelope
	if err := json.Unmarshal(line, &message); err != nil {
		_ = s.writer.Write(errorResponse(nil, NewRPCError(-32700, "Parse error")))
		return
	}
	if message.JSONRPC != JSONRPCVersion {
		_ = s.writer.Write(errorResponse(message.ID, NewRPCError(-32600, "Invalid Request")))
		return
	}

	if message.Method == "" {
		if len(message.ID) == 0 || (!hasJSONField(line, "result") && message.Error == nil) {
			_ = s.writer.Write(errorResponse(message.ID, NewRPCError(-32600, "Invalid Request")))
			return
		}
		if !s.pending.Resolve(message) {
			s.logger.Printf("unmatched reverse RPC response id=%s", string(message.ID))
		}
		return
	}

	if message.Method == "invoke" {
		go s.handleRequest(message)
		return
	}
	s.handleRequest(message)
}

func (s *Server) handleRequest(message Envelope) {
	if len(message.ID) == 0 {
		return
	}

	switch message.Method {
	case "initialize":
		s.handleInitialize(message)
	case "describe":
		_ = s.writer.Write(response(message.ID, contract.ExecutaManifest()))
	case "invoke":
		s.handleInvoke(message)
	case "health":
		_ = s.writer.Write(response(message.ID, map[string]any{
			"status":  "healthy",
			"version": contract.Version,
			"pending": s.pending.Len(),
		}))
	case "shutdown":
		_ = s.writer.Write(response(message.ID, map[string]any{"ok": true}))
		s.stop(NewRPCError(-32800, "Server shutting down"))
	default:
		_ = s.writer.Write(errorResponse(message.ID, NewRPCError(-32601, "Method not found: "+message.Method)))
	}
}

func (s *Server) handleInitialize(message Envelope) {
	var params struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	if len(message.Params) > 0 {
		if err := json.Unmarshal(message.Params, &params); err != nil {
			_ = s.writer.Write(errorResponse(message.ID, NewRPCError(-32602, "Invalid initialize params")))
			return
		}
	}

	negotiated := params.ProtocolVersion
	if negotiated == "" {
		negotiated = "1.1"
	}

	clientCapabilities := map[string]any{}
	if negotiated == protocolV2 {
		clientCapabilities["sampling"] = map[string]any{}
	} else {
		negotiated = "1.1"
	}

	s.stateMu.Lock()
	s.protocolVersion = negotiated
	s.stateMu.Unlock()

	_ = s.writer.Write(response(message.ID, map[string]any{
		"protocolVersion": negotiated,
		"serverInfo": map[string]any{
			"name":    contract.DisplayName,
			"version": contract.Version,
		},
		"client_capabilities": clientCapabilities,
		"capabilities":        map[string]any{},
	}))
}

func (s *Server) handleInvoke(message Envelope) {
	var params struct {
		Tool      string          `json:"tool"`
		Arguments json.RawMessage `json:"arguments"`
		InvokeID  string          `json:"invoke_id"`
		Context   struct {
			InvokeID string `json:"invoke_id"`
		} `json:"context"`
	}
	if err := json.Unmarshal(message.Params, &params); err != nil {
		_ = s.writer.Write(errorResponse(message.ID, NewRPCError(-32602, "Invalid invoke params")))
		return
	}
	if params.Tool != "summarize" {
		_ = s.writer.Write(errorResponse(message.ID, NewRPCError(-32601, "Unknown tool: "+params.Tool)))
		return
	}

	var arguments struct {
		Notes []string `json:"notes"`
	}
	if err := json.Unmarshal(params.Arguments, &arguments); err != nil {
		_ = s.writer.Write(errorResponse(message.ID, NewRPCError(-32602, "arguments.notes must be an array of strings")))
		return
	}
	if err := summarizer.ValidateNotes(arguments.Notes); err != nil {
		_ = s.writer.Write(errorResponse(message.ID, NewRPCError(-32602, err.Error())))
		return
	}

	invokeID := params.InvokeID
	if invokeID == "" {
		invokeID = params.Context.InvokeID
	}
	result, rpcError := s.sample(context.Background(), arguments.Notes, invokeID)
	if rpcError != nil {
		_ = s.writer.Write(errorResponse(message.ID, rpcError))
		return
	}

	_ = s.writer.Write(response(message.ID, map[string]any{
		"success": true,
		"tool":    "summarize",
		"data":    result,
	}))
}

type samplingResult struct {
	Content struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
	Model      string          `json:"model,omitempty"`
	Usage      json.RawMessage `json:"usage,omitempty"`
	StopReason string          `json:"stopReason,omitempty"`
}

func (s *Server) sample(ctx context.Context, notes []string, invokeID string) (map[string]any, *RPCError) {
	s.stateMu.RLock()
	protocolVersion := s.protocolVersion
	s.stateMu.RUnlock()
	// The pinned App harness (anna-app-runtime-local@0.2.0a20) invokes a
	// discovered Executa without an initialize handshake. Let that legacy,
	// wholly uninitialized path reach the host so --no-llm can return its
	// expected sampling error. An explicit non-v2 negotiation is still denied.
	if protocolVersion != "" && protocolVersion != protocolV2 {
		return nil, NewRPCError(-32008, "sampling/createMessage requires negotiated protocolVersion 2.0")
	}

	reverseID := s.nextID.Add(1)
	responseChannel := s.pending.Register(reverseID)
	request := requestEnvelope{
		JSONRPC: JSONRPCVersion,
		ID:      reverseID,
		Method:  samplingMethod,
		Params: map[string]any{
			"messages": []map[string]any{
				{
					"role": "user",
					"content": map[string]any{
						"type": "text",
						"text": summarizer.BuildPrompt(notes),
					},
				},
			},
			"maxTokens":      512,
			"systemPrompt":   "You are a concise assistant. Return only the summary, with no preamble.",
			"includeContext": "none",
			"metadata": map[string]any{
				"invoke_id": invokeID,
				"tool":      "summarize",
			},
		},
	}
	if err := s.writer.Write(request); err != nil {
		s.pending.Remove(reverseID)
		return nil, NewRPCError(-32603, "Failed to write sampling request")
	}

	timer := time.NewTimer(s.samplingTimeout)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		s.pending.Remove(reverseID)
		return nil, NewRPCError(-32800, "Sampling cancelled")
	case <-s.shutdown:
		s.pending.Remove(reverseID)
		return nil, NewRPCError(-32800, "Server shutting down")
	case <-timer.C:
		s.pending.Remove(reverseID)
		return nil, NewRPCError(-32603, "sampling/createMessage timed out")
	case reverseResponse := <-responseChannel:
		if reverseResponse.Error != nil {
			return nil, reverseResponse.Error
		}
		var sampled samplingResult
		if err := json.Unmarshal(reverseResponse.Result, &sampled); err != nil {
			return nil, NewRPCError(-32603, "Host returned an invalid sampling response")
		}
		if sampled.Content.Type != "text" || strings.TrimSpace(sampled.Content.Text) == "" {
			return nil, NewRPCError(-32603, "Host returned an empty sampling response")
		}

		result := map[string]any{"summary": strings.TrimSpace(sampled.Content.Text)}
		if sampled.Model != "" {
			result["model"] = sampled.Model
		}
		if sampled.StopReason != "" {
			result["stopReason"] = sampled.StopReason
		}
		if len(sampled.Usage) > 0 && string(sampled.Usage) != "null" {
			var usage any
			if json.Unmarshal(sampled.Usage, &usage) == nil {
				result["usage"] = usage
			}
		}
		return result, nil
	}
}

func (s *Server) stop(rpcError *RPCError) {
	s.shutdownOnce.Do(func() {
		s.pending.CancelAll(rpcError)
		close(s.shutdown)
	})
}

func hasJSONField(raw []byte, field string) bool {
	var object map[string]json.RawMessage
	if json.Unmarshal(raw, &object) != nil {
		return false
	}
	_, ok := object[field]
	return ok
}

func (s *Server) PendingCount() int {
	return s.pending.Len()
}

func (s *Server) String() string {
	s.stateMu.RLock()
	defer s.stateMu.RUnlock()
	return fmt.Sprintf("Server{protocol=%q,pending=%d}", s.protocolVersion, s.pending.Len())
}
