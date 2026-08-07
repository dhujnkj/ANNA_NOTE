package protocol

import (
	"encoding/json"
	"strconv"
	"strings"
	"sync"
)

type ReverseResponse struct {
	Result json.RawMessage
	Error  *RPCError
}

type PendingManager struct {
	mu      sync.Mutex
	pending map[string]chan ReverseResponse
}

func NewPendingManager() *PendingManager {
	return &PendingManager{pending: make(map[string]chan ReverseResponse)}
}

func (p *PendingManager) Register(id int64) chan ReverseResponse {
	key := strconv.FormatInt(id, 10)
	channel := make(chan ReverseResponse, 1)
	p.mu.Lock()
	p.pending[key] = channel
	p.mu.Unlock()
	return channel
}

func (p *PendingManager) Resolve(message Envelope) bool {
	key := jsonIDKey(message.ID)
	p.mu.Lock()
	channel, ok := p.pending[key]
	if ok {
		delete(p.pending, key)
	}
	p.mu.Unlock()
	if !ok {
		return false
	}
	channel <- ReverseResponse{Result: message.Result, Error: message.Error}
	return true
}

func (p *PendingManager) Remove(id int64) {
	key := strconv.FormatInt(id, 10)
	p.mu.Lock()
	delete(p.pending, key)
	p.mu.Unlock()
}

func (p *PendingManager) CancelAll(rpcError *RPCError) {
	p.mu.Lock()
	channels := make([]chan ReverseResponse, 0, len(p.pending))
	for key, channel := range p.pending {
		channels = append(channels, channel)
		delete(p.pending, key)
	}
	p.mu.Unlock()

	for _, channel := range channels {
		channel <- ReverseResponse{Error: rpcError}
	}
}

func (p *PendingManager) Len() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.pending)
}

func jsonIDKey(id json.RawMessage) string {
	return strings.TrimSpace(string(id))
}
