# EA75 MAX web control

An unofficial web app for the **AULA EA75 MAX** keyboard: lighting effects, key remapping and the built-in screen, straight from the browser. No driver or vendor software needed.

> **Unofficial.** Not affiliated with, endorsed by or supported by AULA. "AULA" and "EA75 MAX" are used only to say which keyboard this works with. Use at your own risk.

## Features

- **Lighting**: all 20 effects with brightness, speed, colour (or rainbow) and direction, and an animated live preview of the keyboard.
- **Key remapping**: base and Fn layers. A key can become another key, a shortcut (Ctrl/Shift/Alt/Win + key), a media key, or nothing.
- **Screen**: upload an image or GIF (up to 141 frames, 135 × 240), with fill/fit and per-frame delays.
- **USB cable and 2.4 GHz dongle**: lighting and keys work over both. The screen needs the cable.
- **Test mode**: logs every command without sending anything.

The keyboard can't report its current settings, so the app remembers what you last applied in the browser.

## Requirements

- **Chrome or Edge** (WebHID). Firefox and Safari don't support it, and neither do phone browsers.
- Open the page on the computer the keyboard is **plugged into**.
- The page must be served over **https://** or from **http://localhost**.

The server only hands out static files. All USB traffic goes from your browser to the keyboard.

## Run it locally

```bash
cd web && python3 -m http.server 8000
```

Open http://localhost:8000 in Chrome or Edge, then click **Connect**.

## Self-host with Docker

Caddy serves the app over HTTPS, so you can open it from any computer on your network.

```bash
cp .env.example .env
```

Set `SITE_ADDRESS` in `.env` to the hostname or IP you'll type in the browser (for example `keyboard.local` or `192.168.1.50`), then:

```bash
docker compose up -d --build
```

The container is read-only, drops all Linux capabilities except binding ports 80/443, and sends a strict Content-Security-Policy.

### Trust the certificate

With `TLS_MODE=internal`, Caddy creates its own certificate authority. Each computer you browse from has to trust it once.

1. Copy the root certificate out of the container:

   ```bash
   docker compose cp ea75:/data/caddy/pki/authorities/local/root.crt ./ea75-root.crt
   ```

2. On Windows, double-click `ea75-root.crt` → **Install Certificate** → **Current User** → **Place all certificates in the following store** → **Trusted Root Certification Authorities**. On macOS, add it to Keychain Access and set it to **Always Trust**.
3. Restart the browser and open `https://<SITE_ADDRESS>`.

The certificate lives in the `caddy_data` volume, so it survives restarts and rebuilds. Only install a root certificate you created yourself.

**Alternatives:** use a real domain (set `TLS_MODE` to your email for Let's Encrypt), a Tailscale `*.ts.net` name, or your existing reverse proxy. Any HTTPS that the browser trusts works.

## Project layout

```
web/                the app (plain HTML, CSS and JavaScript modules; no build step)
  index.html        page structure
  app.js            UI and state
  hid.js            keyboard protocol over WebHID (cable and dongle)
  effects.js        live-preview lighting simulations
  layout.js         key positions and HID codes
  style.css
Dockerfile, Caddyfile, docker-compose.yml, .env.example
```

## How it works

The protocol was worked out for interoperability by studying how the official Windows software talks to the keyboard. The packet formats are documented in the comments in `web/hid.js`. No vendor code or files are included in this repository.

Everything in the app has been tested on a real EA75 MAX: lighting, base- and Fn-layer remaps and screen uploads over the cable, and lighting and remaps over the dongle. The live-preview animations are approximations, not copies of the firmware's effects.

## License

[MIT](LICENSE)
