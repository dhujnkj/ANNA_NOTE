package contract

import "testing"

func TestManifestContract(t *testing.T) {
	t.Parallel()
	manifest := ExecutaManifest()
	if manifest.Name != ToolID {
		t.Fatalf("manifest name = %q, want %q", manifest.Name, ToolID)
	}
	if len(manifest.HostCapabilities) != 1 || manifest.HostCapabilities[0] != "llm.sample" {
		t.Fatalf("unexpected host capabilities: %#v", manifest.HostCapabilities)
	}
	if len(manifest.Tools) != 1 || manifest.Tools[0].Name != "summarize" {
		t.Fatalf("unexpected tools: %#v", manifest.Tools)
	}
	if len(manifest.Tools[0].Parameters) != 1 || manifest.Tools[0].Parameters[0].Name != "notes" {
		t.Fatalf("unexpected parameters: %#v", manifest.Tools[0].Parameters)
	}
}
