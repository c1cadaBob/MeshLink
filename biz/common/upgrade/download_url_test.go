package upgrade

import "testing"

func TestBuildDownloadURL(t *testing.T) {
	asset, err := detectAssetName()
	if err != nil {
		t.Skipf("no release asset for this platform: %v", err)
	}
	const releases = "https://github.com/c1cadaBob/MeshLink/releases/"
	const proxy = "https://mirror.example.com/"
	const custom = "https://downloads.example.com/agent"
	for _, tc := range []struct {
		name string
		opt  Options
		want string
	}{
		{"default", Options{}, releases + "latest/download/" + asset},
		{"latest", Options{Version: " latest ", GithubProxy: proxy}, releases + "latest/download/" + asset},
		{"tag", Options{Version: " v0.2.0 "}, releases + "download/v0.2.0/" + asset},
		{"proxied tag", Options{Version: "v0.2.0", UseGithubProxy: true, GithubProxy: proxy}, proxy + releases + "download/v0.2.0/" + asset},
		{"manual URL wins", Options{DownloadURL: custom, Version: "v0.2.0", UseGithubProxy: true, GithubProxy: proxy}, custom},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := buildDownloadURL(tc.opt)
			if err != nil || got != tc.want {
				t.Fatalf("buildDownloadURL() = %q, %v, want %q", got, err, tc.want)
			}
		})
	}
}
