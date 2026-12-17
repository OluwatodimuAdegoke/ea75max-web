# EA75 MAX control app: a static site served by Caddy over HTTPS.
FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY web/ /srv/
