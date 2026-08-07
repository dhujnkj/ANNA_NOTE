package contract

const (
	ToolID      = "tool-dev-mini-notes-summarizer"
	DisplayName = "Mini Notes Summarizer"
	Description = "Summarizes Mini Notes by borrowing the host LLM."
)

// Version is a variable so release builds can inject the tag-derived version
// with -ldflags -X. Local development keeps the repository default.
var Version = "1.0.0"

type Parameter struct {
	Name        string         `json:"name"`
	Type        string         `json:"type"`
	Description string         `json:"description"`
	Required    bool           `json:"required"`
	Items       map[string]any `json:"items,omitempty"`
}

type ToolDefinition struct {
	Name        string      `json:"name"`
	Description string      `json:"description"`
	Parameters  []Parameter `json:"parameters"`
	Timeout     int         `json:"timeout,omitempty"`
}

type Runtime struct {
	Type string `json:"type"`
}

type Manifest struct {
	Name             string           `json:"name"`
	DisplayName      string           `json:"display_name"`
	Version          string           `json:"version"`
	Description      string           `json:"description"`
	HostCapabilities []string         `json:"host_capabilities"`
	Tools            []ToolDefinition `json:"tools"`
	Runtime          Runtime          `json:"runtime"`
}

func ExecutaManifest() Manifest {
	return Manifest{
		Name:             ToolID,
		DisplayName:      DisplayName,
		Version:          Version,
		Description:      Description,
		HostCapabilities: []string{"llm.sample"},
		Tools: []ToolDefinition{
			{
				Name:        "summarize",
				Description: "Summarize the supplied notes.",
				Timeout:     60,
				Parameters: []Parameter{
					{
						Name:        "notes",
						Type:        "array",
						Description: "Ordered note contents",
						Required:    true,
						Items:       map[string]any{"type": "string"},
					},
				},
			},
		},
		Runtime: Runtime{Type: "binary"},
	}
}
