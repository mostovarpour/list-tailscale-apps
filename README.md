# Taildeck

A launcher and short-link server for web apps on one Tailscale machine. Run it on your Mac mini. Open the dashboard over HTTPS from another device on your tailnet. Click an app to launch it or copy a shortcut such as `https://studio-mac-mini.example.ts.net:9443/photos`.

![Taildeck with six sample apps on a Mac mini](docs/preview.png)

## Install on the Mac mini

Use a current [Node.js LTS](https://nodejs.org/) (22 or later) and a signed-in Tailscale client. No npm packages, API keys or admin privileges are needed by Taildeck.

1. Copy the project to your Mac mini. In Terminal, change into the folder with `install-macos.mjs` and run the following as your logged-in macOS user.

   ```sh
   node install-macos.mjs
   ```

   The installer starts a LaunchAgent and prints the commands for the Tailscale CLI it found. Visit [http://127.0.0.1:8787](http://127.0.0.1:8787) on the Mac to check the list. Use the pencil to give a port-only app a name like **Immich** and a shortcut like **photos**.

2. Check the existing routes. If `tailscale` isn't on your PATH, use the full command printed by the installer or [install the macOS CLI integration](https://tailscale.com/docs/reference/tailscale-cli?tab=macos).

   ```sh
   tailscale serve status
   ```

3. Publish Taildeck on a dedicated, free HTTPS port. This example uses 9443. Leave existing routes in place.

   ```sh
   tailscale serve --bg --https=9443 http://127.0.0.1:8787
   ```

4. Bookmark the full HTTPS URL printed by [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve). Serve manages the certificate and forwards requests locally. After publishing, select **Refresh** in Taildeck to update copied links.

5. Optionally enable redirects for short [MagicDNS](https://tailscale.com/docs/features/magicdns) addresses. If port 80 is free, run the following on the same host.

   ```sh
   tailscale serve --bg --http=80 http://127.0.0.1:8787
   ```

   For example, `http://studio-mac-mini/photos` redirects to the HTTPS shortcut, which opens the original destination. The initial request uses HTTP over the tailnet. Use the full HTTPS address to start with TLS. [Tailscale certificates require the full DNS name](https://tailscale.com/docs/how-to/set-up-https-certificates).

## Use the launcher

- Click an app to open it. Press `/` to search by name, shortcut or URL, then Enter to open the first result. Stars save favorites in the current browser.
- Click the shortcut under an app to copy its URL. You can use it even with the dashboard closed.
- Taildeck reads `tailscale serve status --json` on the host. It lists HTTP(S) handlers, including paths, foreground routes and web services. The visible dashboard checks every 30 seconds. Configured routes may have offline backends.
- Apps exposed directly on a tailnet IP or through a different proxy won't appear automatically. Use **Add app** with a URL that works from your other devices. Avoid `localhost` and URLs containing secrets.
- Port-only routes start with names like **App on 8443**. Save a custom shortcut to reserve it for that destination. If the route disappears, the entry hides until the same URL returns. Manual entries stay visible until removed.

## Access and data

Taildeck binds to `127.0.0.1`. Use **Serve** for tailnet access. Avoid Funnel, which publishes to the internet. Anyone allowed to reach Taildeck can see all listed names and URLs. Use your tailnet access policy to limit the launcher port. Opening an app still requires access to that destination.

Edit from `http://127.0.0.1:8787` on the Mac. Visitors through Serve are read-only by default. To also allow your own Tailscale account to edit, supply its login when installing or updating.

```sh
TAILDECK_OWNER='you@example.com' node install-macos.mjs
```

This relies on [Serve's identity headers](https://tailscale.com/docs/features/tailscale-serve). Only proxy directly through Tailscale Serve. Clients on tagged devices have no user identity. Local users on the host are trusted.

## Operation

- The LaunchAgent runs while your macOS user is logged in. Keep the Mac awake for continuous access. Installed files are in `~/Library/Application Support/Taildeck`. Logs are in `~/Library/Logs/Taildeck.log`.
- To update, rerun the installer with your chosen settings. Set `PORT` to change the local port or `TAILSCALE_BIN` to specify the CLI's absolute path. Adjust the Serve target if you change the local port.
- Customizations and manual apps are in `~/.config/taildeck/apps.json`. Reinstalling preserves them. To remove a dormant shortcut, stop Taildeck before editing this file.
- To uninstall, first verify the port with `tailscale serve status`. Remove only the launcher routes, for example `tailscale serve --https=9443 off` and, if enabled for Taildeck, `tailscale serve --http=80 off`. Then run `node install-macos.mjs --uninstall` to stop and remove the LaunchAgent. Files and preferences are retained.

## Try it without installing

```sh
node server.mjs --demo
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). Demo links point to example hosts and edits last until restart. Omit `--demo` for real discovery in the foreground. Run the tests with `node --test`.
