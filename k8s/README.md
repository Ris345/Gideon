# head-machine on Kubernetes (Docker Desktop)

Plain manifests + kustomize. Images are built with `docker build` and consumed in-cluster via Docker Desktop's shared image store (no registry needed, no `pull`).

## One-time

1. Enable Kubernetes in Docker Desktop (Settings → Kubernetes → Enable).
2. Make sure `kubectl config current-context` is `docker-desktop`.
3. Make sure `backend/google-oauth.json`, `backend/google-oauth-desktop.json`, and `backend/.gmail-mcp/credentials.json` exist (or stub them if you'll skip Google MCP servers).

## Build images into the local Docker daemon

```sh
docker build -f docker/Dockerfile.backend  -t head-machine-backend:latest  .
docker build -f docker/Dockerfile.frontend -t head-machine-frontend:latest .
```

Docker Desktop's k8s shares the image store, so `imagePullPolicy: IfNotPresent` finds them.

## Apply

```sh
kubectl kustomize --load-restrictor=LoadRestrictionsNone k8s/base | kubectl apply -f -
kubectl -n gideon rollout status deploy/backend
kubectl -n gideon get all
```

LAN check: http://localhost:30080
Public access is off by default. Gideon has no login, so add one (e.g. Cloudflare Access) before uncommenting `cloudflared-deployment.yaml` in `base/kustomization.yaml`. That manifest starts a Quick Tunnel with a random public URL, which Access cannot protect; switch it to the token form shown in its comments first.

## Rebuild loop

Images are mutable `:latest` tags. After a rebuild, roll pods:

```sh
docker build -f docker/Dockerfile.backend -t head-machine-backend:latest .
kubectl -n gideon rollout restart deploy/backend
```

## Logs / debug

```sh
kubectl -n gideon logs -f deploy/backend
kubectl -n gideon exec -it deploy/backend -- sh
```

## Teardown

```sh
kubectl delete -k k8s/base
```

## Notes

- `backend/.env` is turned into Secret `gideon-env` by kustomize's `secretGenerator`. The hash suffix changes when the file changes, so pods auto-roll on next `apply`.
- `gideon-google-creds` Secret contains the OAuth JSONs mounted read-only. If the gmail MCP server tries to refresh and write a new token, it will fail — refresh on the host and re-apply.
- Conversation history (`backend/.gideon-history.json`) lives in the pod's writable layer and is lost on pod restart. Memory graph persists via the `gideon-state` PVC at `/app/backend/data/.memory.jsonl`.
- No Ingress controller used — frontend is `type: NodePort` at `:30080`. Cloudflared targets the Service DNS directly, so no node port is actually required for the public path; it's there so you can also hit it on LAN.
