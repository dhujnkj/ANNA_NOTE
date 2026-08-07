package protocol

import (
	"bufio"
	"encoding/json"
	"io"
	"sync"
)

type FrameWriter struct {
	mu     sync.Mutex
	writer *bufio.Writer
}

func NewFrameWriter(output io.Writer) *FrameWriter {
	return &FrameWriter{writer: bufio.NewWriter(output)}
}

func (w *FrameWriter) Write(value any) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	payload, err := json.Marshal(value)
	if err != nil {
		return err
	}
	if _, err := w.writer.Write(payload); err != nil {
		return err
	}
	if err := w.writer.WriteByte('\n'); err != nil {
		return err
	}
	return w.writer.Flush()
}
