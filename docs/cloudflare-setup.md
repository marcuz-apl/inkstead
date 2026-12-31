# From a NAS to the first post by email, with Cloudflare

This is the whole way, in the order that worked on a Synology NAS with a Cloudflare Tunnel, with the questions and errors that came up. At the end you send an email with a `.md` file and pictures, and it is a post on your blog moments later.

All addresses here are examples. Put your own in their place: `blog.example.org` for the blog, `post@example.org` for the address you send posts to, `you@example.org` for the address you send from, `192.168.1.20` for the NAS and `yourname` for your Docker Hub account.

```
Visitors:   browser -> Cloudflare -> tunnel -> NAS, port 4080
Posts:      your email -> Email Routing -> Worker "inkstead-email" -> https://blog.example.org/api/email -> tunnel -> NAS
```

You need:

- a domain at Cloudflare, with Email Routing on (Compute, Email Service, Email Routing). It adds mail records to the domain, so don't turn it on for a domain whose mail is somewhere else
- a Cloudflare Tunnel that runs on the NAS or in your network
- Docker on the NAS, and an image of Inkstead: see [Run it in Docker](../README.md#run-it-in-docker)
- a computer with Node.js, only for steps 1 and 6

## 1. Make the key

One key is shared by the blog and the Worker, so nobody else can hand in emails. Make it once, on any computer, with one of these:

```
openssl rand -hex 32
```
```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

- **Does it come from Cloudflare?** No. It is a random text of your own.
- **Is it tied to the computer that made it?** No. The same text goes into two places: `.env` on the NAS (step 2) and the Worker (step 6).

Keep it to yourself, like a password.

## 2. Start the blog on the NAS

1. Make a folder, such as `/volume1/docker/inkstead`, with these in it:

   | What | Where from |
   | --- | --- |
   | `docker-compose.yml` | This project |
   | `.env` | A copy of `.env.example`, filled in as below |
   | `data/` | A new empty folder, or the one of the blog you had until now |

2. In `docker-compose.yml`, write the full name of the image that you pushed:

   ```
   image: yourname/inkstead:latest
   ```

3. Fill in `.env`. The command `id` on the NAS shows the numbers for the last two lines. `data/` must belong to that user:

   ```
   POST_SENDER=you@example.org
   POST_SECRET=quiet-river-9
   CLOUDFLARE_EMAIL_KEY=the key of step 1
   PUID=1026
   PGID=100
   ```

4. If you move a blog, stop the old one first. Then copy its whole `data` folder, with every file that starts with `inkstead.db`: the newest changes can be in the one that ends in `-wal`.
5. Start it, and look whether it answers:

   ```
   docker compose pull
   docker compose up -d
   curl http://localhost:4080/health
   ```

   It prints `ok`.

| Error | What to do |
| --- | --- |
| `env_file.0 must be a string` | The NAS has an older Docker Compose. Under `env_file:`, write only `- .env`. The file in this project does so now |
| `pull access denied for inkstead` | The image line must have the full name that you pushed, with your account in front. If the image is private, run `docker login` on the NAS first |
| `permission denied` | Put `sudo` in front of the command |
| `EACCES` in `docker logs inkstead` | `data/` belongs to somebody else than `PUID` and `PGID` |

## 3. Connect the tunnel

In the Cloudflare dashboard, open your tunnel and add a public hostname:

| Field | Value |
| --- | --- |
| Hostname | `blog.example.org` |
| Type | HTTP, not HTTPS. Visitors still get https from Cloudflare |
| Address | `192.168.1.20:4080`, the address of the NAS in your network |

Don't write `localhost`: if the tunnel runs in a container, that means the container itself and not the NAS.

Then open `https://blog.example.org/admin`, sign in, and put `https://blog.example.org` into Settings, Title and tagline, Web address.

## 4. Look in the panel

Settings, Advanced, Email posting must say **On**, and that Cloudflare hands over new emails right away. If something is missing, it says what. After a change in `.env`, run `docker compose up -d` again.

## 5. Try the door for emails

From any computer, here for Windows PowerShell:

```
curl.exe -s -o NUL -w "%{http_code}" -X POST https://blog.example.org/api/email
```

On Linux or a Mac, write `curl` and `/dev/null` instead of `curl.exe` and `NUL`.

| Answer | Meaning |
| --- | --- |
| **401** | **Right.** The blog is there and asks for the key |
| 404 | The blog has no key yet: look at `.env`, then `docker compose up -d` |
| 403 | Something at Cloudflare stands before the blog. If it is Cloudflare Access, add a Bypass policy for `/api/email`. The key protects it |
| 502 | The tunnel can't reach the blog. Look at the address and port in step 3 |

## 6. Install the Worker

On a computer with Node.js, open a terminal in the folder `cloudflare` of this project. Run these one after the other:

```
npx wrangler login
npx wrangler deploy
npx wrangler secret put BLOG_URL
npx wrangler secret put EMAIL_KEY
```

1. `login` opens the browser, where you allow it for your account.
2. `deploy` uploads the Worker. After `Uploaded inkstead-email` it can say `No targets deployed`. That is normal: this Worker has no web address, it only takes emails.
3. For `BLOG_URL`, paste `https://blog.example.org`.
4. For `EMAIL_KEY`, paste the key of step 1. Nothing shows while you paste.

- **PowerShell refuses `npx`** because scripts are blocked: write `npx.cmd`.
- **"Build with your favorite AI agent"** in the dashboard isn't needed for this.
- **Must this computer stay on?** No. The Worker and its two secrets are at Cloudflare now.

## 7. Send the emails to the Worker

In the dashboard, open Compute, Email Service, Email Routing, Routing Rules. Edit the rule of `post@example.org`, or make one:

- Action: **Send to a Worker**
- Worker: **inkstead-email**

Leave the rules of your other addresses as they are. They go on to where they went before.

## 8. Send the first post

1. For posts that are public right away, turn on Settings, Advanced, Email posting, **Publish automatically**. Otherwise each email becomes a draft.
2. Send an email from `you@example.org`:

   ```
   To:       post@example.org
   Subject:  quiet-river-9 My first post
   Attached: my-first-post.md, photo.webp
   ```

3. Within moments it is under Latest emails in the panel, and with Publish automatically on the blog too.

If it isn't, look at [When a post doesn't show up](../README.md#when-a-post-doesnt-show-up) and at the logs of the Worker in the dashboard.

## Coming from Gmail or Resend

Both can stay on while you try Cloudflare. When the first post has come in this way, empty their lines in `.env`, run `docker compose up -d`, and delete the app password at Google or the key at Resend.

If you stay with Gmail, use a mailbox that is only for the blog. In one that you use every day, all other mail is looked at too and listed as refused.

## To change something later

| What | Where |
| --- | --- |
| A new key | `.env` on the NAS and `docker compose up -d`, then `npx wrangler secret put EMAIL_KEY` with the same key |
| Another web address of the blog | The tunnel, Web address in the settings, and `npx wrangler secret put BLOG_URL` |
| Your sending address or secret word | `.env` on the NAS, and `docker compose up -d` |
| A new version of Inkstead | Only the image. The Worker stays, unless the release says otherwise |
