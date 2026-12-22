# Hosting PDF Station yourself

The server only hands out the page. All work on files happens in the visitor's browser, so the server never sees a file, and it needs no database and almost no power.

## With Docker

```bash
git clone https://github.com/jssrom/PDFStation.git
cd PDFStation
docker compose up -d --build
```

Then open `http://localhost:8080`.

## Without Docker

You need Node.js 22.

```bash
npm ci
npm run build
node scripts/serve.mjs dist        # PORT=3000 to use another port
```

## HTTPS

Browsers only allow installing the app and working offline over HTTPS (or on `localhost`). Put the server behind something that adds HTTPS, such as Caddy, nginx or your cloud provider, and let that also send `Strict-Transport-Security`.

## Security headers

`scripts/serve.mjs` sends these with every answer. If you use another server for the files in `dist/`, send the same ones.

| Header | Value | Why |
|---|---|---|
| `Content-Security-Policy` | The policy from `dist/index.html`, plus `frame-ancestors 'none'` | The page can only talk to your server, and to jsDelivr for the language files of text recognition |
| `X-Frame-Options` | `DENY` | No other site can show the app inside its own page |
| `X-Content-Type-Options` | `nosniff` | Files are only used as what they are |
| `Referrer-Policy` | `no-referrer` | Links do not tell where people came from |
| `Permissions-Policy` | Camera for the app itself, nothing else | The scanner tool uses the camera |
| `Cross-Origin-Opener-Policy` | `same-origin` | Other windows cannot reach into the app |

Don't add `Cross-Origin-Embedder-Policy`: nothing here needs it, and desktop Safari then refuses to start a second PDF worker.

## In a subfolder

To serve the app from `https://example.org/pdf/`, build it with that path and put the content of `dist/` there:

```bash
VITE_BASE_PATH=/pdf/ npm run build
```

## Your own changes

The app contains MuPDF, which is under the AGPL. If you change the app and let other people use it, you must offer them your source code. See [the licence notes](./LICENCES.md).
