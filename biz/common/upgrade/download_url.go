package upgrade

import (
	"net/url"
	"strings"
)

func buildDownloadURL(opt Options) (string, error) {
	if u := strings.TrimSpace(opt.DownloadURL); len(u) > 0 {
		return u, nil
	}
	asset, err := detectAssetName()
	if err != nil {
		return "", err
	}
	release := "latest/download"
	if version := strings.TrimSpace(opt.Version); version != "" && version != "latest" {
		release = "download/" + url.PathEscape(version)
	}
	download := "https://github.com/c1cadaBob/MeshLink/releases/" + release + "/" + asset
	if opt.UseGithubProxy && len(strings.TrimSpace(opt.GithubProxy)) > 0 {
		download = strings.TrimRight(strings.TrimSpace(opt.GithubProxy), "/") + "/" + download
	}
	return download, nil
}
