package main

import (
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestWeightsAndRoutes(t *testing.T) {
	dir := t.TempDir()
	filename := "speaker_encoder.onnx"
	data := []byte("test model")
	spec := artifact{int64(len(data)), fmt.Sprintf("%x", sha256.Sum256(data))}
	source := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write(data) }))
	defer source.Close()
	target := filepath.Join(dir, filename)
	bad := spec
	bad.Bytes++
	if fetchFile(source.Client(), source.URL, target, bad) == nil {
		t.Fatal("accepted invalid file")
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatal("partial file")
	}
	if err := fetchFile(source.Client(), source.URL, target, spec); err != nil {
		t.Fatal(err)
	}
	if err := fetchFile(source.Client(), "invalid:", target, spec); err != nil {
		t.Fatal("cached model", err)
	}
	h := routes(t.TempDir(), dir, manifest{Files: map[string]artifact{filename: spec}})
	for _, v := range []struct {
		method, path string
		code         int
	}{{"GET", "/models/" + filename, 200}, {"POST", "/models/" + filename, 405}, {"GET", "/models/unknown.onnx", 404}} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(v.method, v.path, nil))
		if rec.Code != v.code {
			t.Errorf("%s %s: %d", v.method, v.path, rec.Code)
		}
	}
}
