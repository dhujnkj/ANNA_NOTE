package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"example.com/anna-mini-notes-summarizer/internal/contract"
)

const binaryName = "mini-notes-summarizer"

const versionVariable = "example.com/anna-mini-notes-summarizer/internal/contract.Version"

type archiveManifest struct {
	Name    string                 `json:"name"`
	Version string                 `json:"version"`
	Runtime archiveManifestRuntime `json:"runtime"`
}

type archiveManifestRuntime struct {
	Binary archiveBinaryRuntime `json:"binary"`
}

type archiveBinaryRuntime struct {
	Entrypoint  map[string]string `json:"entrypoint"`
	Permissions map[string]string `json:"permissions"`
}

func main() {
	output := flag.String("output", "dist", "output directory")
	version := flag.String("version", contract.Version, "archive version")
	goos := flag.String("goos", runtime.GOOS, "target GOOS")
	goarch := flag.String("goarch", runtime.GOARCH, "target GOARCH")
	platform := flag.String("platform", "", "Anna platform key override")
	flag.Parse()
	if strings.TrimSpace(*version) == "" {
		fatal(errors.New("version cannot be empty"))
	}

	resolvedPlatform, err := platformKey(*goos, *goarch)
	if err != nil {
		fatal(err)
	}
	if *platform != "" {
		if *platform != resolvedPlatform {
			fatal(fmt.Errorf("platform %q does not match %s/%s (%s)", *platform, *goos, *goarch, resolvedPlatform))
		}
		resolvedPlatform = *platform
	}

	outputDir, err := filepath.Abs(*output)
	if err != nil {
		fatal(err)
	}
	if err := os.MkdirAll(outputDir, 0o755); err != nil {
		fatal(err)
	}

	staging, err := os.MkdirTemp("", "mini-notes-package-*")
	if err != nil {
		fatal(err)
	}
	defer os.RemoveAll(staging)

	binDir := filepath.Join(staging, "bin")
	if err := os.MkdirAll(binDir, 0o755); err != nil {
		fatal(err)
	}
	executable := binaryName
	if *goos == "windows" {
		executable += ".exe"
	}
	binaryPath := filepath.Join(binDir, executable)

	ldflags := fmt.Sprintf("-s -w -X %s=%s", versionVariable, *version)
	command := exec.Command("go", "build", "-trimpath", "-ldflags="+ldflags, "-o", binaryPath, "./cmd/mini-notes-summarizer")
	command.Env = append(os.Environ(), "GOOS="+*goos, "GOARCH="+*goarch, "CGO_ENABLED=0")
	command.Stdout = os.Stderr
	command.Stderr = os.Stderr
	if err := command.Run(); err != nil {
		fatal(fmt.Errorf("build %s: %w", resolvedPlatform, err))
	}
	if *goos != "windows" {
		if err := os.Chmod(binaryPath, 0o755); err != nil {
			fatal(err)
		}
	}
	if *goos == runtime.GOOS && *goarch == runtime.GOARCH {
		if err := smokeBinary(binaryPath, *version); err != nil {
			fatal(err)
		}
	}

	manifest := archiveManifest{
		Name:    contract.ToolID,
		Version: *version,
		Runtime: archiveManifestRuntime{Binary: archiveBinaryRuntime{
			Entrypoint: map[string]string{
				"default":        "bin/" + binaryName,
				"windows-x86_64": "bin/" + binaryName + ".exe",
			},
			Permissions: map[string]string{"bin/" + binaryName: "0o755"},
		}},
	}
	manifestBytes, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		fatal(err)
	}
	manifestBytes = append(manifestBytes, '\n')
	if err := os.WriteFile(filepath.Join(staging, "manifest.json"), manifestBytes, 0o644); err != nil {
		fatal(err)
	}

	archiveBase := binaryName + "-" + resolvedPlatform
	var archivePath string
	if *goos == "windows" {
		archivePath = filepath.Join(outputDir, archiveBase+".zip")
		err = writeZip(archivePath, staging, []string{"manifest.json", "bin/" + executable})
	} else {
		archivePath = filepath.Join(outputDir, archiveBase+".tar.gz")
		err = writeTarGz(archivePath, staging, []string{"manifest.json", "bin/" + executable})
	}
	if err != nil {
		fatal(err)
	}
	fmt.Println(archivePath)
}

func platformKey(goos, goarch string) (string, error) {
	switch goos + "/" + goarch {
	case "darwin/arm64":
		return "darwin-arm64", nil
	case "darwin/amd64":
		return "darwin-x86_64", nil
	case "windows/amd64":
		return "windows-x86_64", nil
	default:
		return "", fmt.Errorf("unsupported release target %s/%s", goos, goarch)
	}
}

func writeTarGz(destination, root string, paths []string) error {
	file, err := os.Create(destination)
	if err != nil {
		return err
	}
	defer file.Close()
	gzipWriter := gzip.NewWriter(file)
	defer gzipWriter.Close()
	tarWriter := tar.NewWriter(gzipWriter)
	defer tarWriter.Close()

	for _, relative := range paths {
		clean := filepath.ToSlash(filepath.Clean(relative))
		if strings.HasPrefix(clean, "../") || filepath.IsAbs(relative) {
			return fmt.Errorf("unsafe archive path %q", relative)
		}
		source := filepath.Join(root, filepath.FromSlash(clean))
		info, err := os.Stat(source)
		if err != nil {
			return err
		}
		header, err := tar.FileInfoHeader(info, "")
		if err != nil {
			return err
		}
		header.Name = clean
		header.ModTime = time.Unix(0, 0)
		if strings.HasPrefix(clean, "bin/") {
			header.Mode = 0o755
		} else {
			header.Mode = 0o644
		}
		if err := tarWriter.WriteHeader(header); err != nil {
			return err
		}
		input, err := os.Open(source)
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(tarWriter, input)
		closeErr := input.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

func writeZip(destination, root string, paths []string) error {
	file, err := os.Create(destination)
	if err != nil {
		return err
	}
	defer file.Close()
	zipWriter := zip.NewWriter(file)
	defer zipWriter.Close()

	for _, relative := range paths {
		clean := filepath.ToSlash(filepath.Clean(relative))
		if strings.HasPrefix(clean, "../") || filepath.IsAbs(relative) {
			return fmt.Errorf("unsafe archive path %q", relative)
		}
		source := filepath.Join(root, filepath.FromSlash(clean))
		info, err := os.Stat(source)
		if err != nil {
			return err
		}
		header, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		header.Name = clean
		header.Method = zip.Deflate
		if strings.HasPrefix(clean, "bin/") {
			header.SetMode(0o755)
		} else {
			header.SetMode(0o644)
		}
		writer, err := zipWriter.CreateHeader(header)
		if err != nil {
			return err
		}
		input, err := os.Open(source)
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(writer, input)
		closeErr := input.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

func smokeBinary(binaryPath, expectedVersion string) error {
	command := exec.Command(binaryPath)
	command.Stdin = strings.NewReader("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"describe\"}\n")
	var stdout bytes.Buffer
	var stderr bytes.Buffer
	command.Stdout = &stdout
	command.Stderr = &stderr
	if err := command.Run(); err != nil {
		return fmt.Errorf("describe smoke test failed: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	var response struct {
		Result struct {
			Name    string `json:"name"`
			Version string `json:"version"`
		} `json:"result"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(bytes.TrimSpace(stdout.Bytes()), &response); err != nil {
		return fmt.Errorf("describe smoke test returned invalid JSON: %w", err)
	}
	if response.Error != nil {
		return fmt.Errorf("describe smoke test returned error: %s", response.Error.Message)
	}
	if response.Result.Name != contract.ToolID {
		return fmt.Errorf("describe smoke test name %q, want %q", response.Result.Name, contract.ToolID)
	}
	if response.Result.Version != expectedVersion {
		return fmt.Errorf("describe smoke test version %q, want %q", response.Result.Version, expectedVersion)
	}
	return nil
}

func fatal(err error) {
	if err == nil || errors.Is(err, flag.ErrHelp) {
		return
	}
	fmt.Fprintln(os.Stderr, "package:", err)
	os.Exit(1)
}
