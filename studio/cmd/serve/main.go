// Serve the browser studio over loopback; voice samples never enter this server.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"time"
)

type artifact struct {
	Bytes  int64  `json:"bytes"`
	Digest string `json:"sha256"`
}
type manifest struct {
	Repo     string
	Revision string
	Files    map[string]artifact
}

func verified(reader io.Reader, spec artifact, dst io.Writer) error {
	sum := sha256.New()
	n, err := io.Copy(io.MultiWriter(sum, dst), io.LimitReader(reader, spec.Bytes+1))
	if err != nil {
		return err
	}
	if n != spec.Bytes || hex.EncodeToString(sum.Sum(nil)) != spec.Digest {
		return errors.New("kích thước hoặc SHA-256 không khớp")
	}
	return nil
}

func fetchFile(client *http.Client, url, target string, spec artifact) error {
	if f, err := os.Open(target); err == nil {
		check := verified(f, spec, io.Discard)
		f.Close()
		if check == nil {
			return nil
		}
		// Never replace an existing, unverified file silently.
		return fmt.Errorf("%s: %w", target, check)
	} else if !os.IsNotExist(err) {
		return err
	}
	resp, err := client.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: %s", url, resp.Status)
	}
	tmp, err := os.CreateTemp(filepath.Dir(target), ".bila-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	check := verified(resp.Body, spec, tmp)
	closeErr := tmp.Close()
	if check != nil {
		return check
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), target)
}

func routes(dist, models string, model manifest) http.Handler {
	mux := http.NewServeMux()
	if models != "" {
		for name := range model.Files {
			name := name
			mux.HandleFunc("GET /models/"+name, func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/octet-stream")
				http.ServeFile(w, r, filepath.Join(models, name))
			})
		}
	}
	files := http.FileServer(http.Dir(dist))
	mux.Handle("GET /", files)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
		w.Header().Set("Cross-Origin-Embedder-Policy", "credentialless")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		mux.ServeHTTP(w, r)
	})
}

func main() {
	addr := flag.String("listen", "127.0.0.1:4173", "địa chỉ HTTP")
	dist := flag.String("dir", "dist", "thư mục web đã build")
	models := flag.String("models", "", "thư mục chứa các đồ thị ONNX")
	download := flag.Bool("download", false, "tải và kiểm SHA-256 các đồ thị trước khi phục vụ")
	flag.Parse()
	b, err := os.ReadFile(filepath.Join(*dist, "data", "model.json"))
	if err != nil {
		log.Fatal("chạy npm run build trước: ", err)
	}
	var m manifest
	if err = json.Unmarshal(b, &m); err != nil {
		log.Fatal(err)
	}
	if *download {
		if *models == "" {
			log.Fatal("-download cần -models THU_MUC")
		}
		if err = os.MkdirAll(*models, 0755); err != nil {
			log.Fatal(err)
		}
		client := &http.Client{Timeout: 10 * time.Minute}
		names := make([]string, 0, len(m.Files))
		for name := range m.Files {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			log.Print("Kiểm tra ", name)
			if err = fetchFile(client, "https://huggingface.co/"+m.Repo+"/resolve/"+m.Revision+"/"+name, filepath.Join(*models, name), m.Files[name]); err != nil {
				log.Fatal(err)
			}
		}
	}
	mime.AddExtensionType(".wasm", "application/wasm")
	mime.AddExtensionType(".mjs", "text/javascript; charset=utf-8")
	suffix := "/"
	if *models != "" {
		suffix = "/?models=local"
	}
	log.Print("Mở http://", *addr, suffix)
	srv := &http.Server{Addr: *addr, Handler: routes(*dist, *models, m), ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
