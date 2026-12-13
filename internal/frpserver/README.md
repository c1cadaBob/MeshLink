# FRP server fork notes

This package keeps three server source files based on [fatedier/frp v0.65.0](https://github.com/fatedier/frp/tree/v0.65.0/server), under the included Apache 2.0 license. The rest of FRP, including proxy and virtual host routing code, comes from the Go module pinned in `go.mod`.

The local changes retain and close the HTTP server, and close resources if server construction fails. Upstream leaves the HTTP listener open on shutdown and can leave earlier listeners open when a later listener fails, preventing entry restart and rollback. The dependency upgrade to FRP v0.70.1 brings the vulnerable HTTP routing implementation onto its fixed version while preserving this local listener lifecycle behavior.

When upgrading FRP, compare these files with the new upstream server package and recheck security fixes across both this fork and the module packages it imports. Remove this copy when upstream releases the listeners correctly.
