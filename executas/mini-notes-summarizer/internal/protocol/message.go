package protocol

import "encoding/json"

const JSONRPCVersion = "2.0"

type Envelope struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *RPCError       `json:"error,omitempty"`
}

type RPCError struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data,omitempty"`
}

type responseEnvelope struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *RPCError       `json:"error,omitempty"`
}

type requestEnvelope struct {
	JSONRPC string `json:"jsonrpc"`
	ID      int64  `json:"id"`
	Method  string `json:"method"`
	Params  any    `json:"params"`
}

func response(id json.RawMessage, result any) responseEnvelope {
	if len(id) == 0 {
		id = json.RawMessage("null")
	}
	return responseEnvelope{JSONRPC: JSONRPCVersion, ID: id, Result: result}
}

func errorResponse(id json.RawMessage, rpcError *RPCError) responseEnvelope {
	if len(id) == 0 {
		id = json.RawMessage("null")
	}
	return responseEnvelope{JSONRPC: JSONRPCVersion, ID: id, Error: rpcError}
}

func NewRPCError(code int, message string) *RPCError {
	return &RPCError{Code: code, Message: message}
}
