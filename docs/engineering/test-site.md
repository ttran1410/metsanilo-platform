---
status: current
area: engineering
code:
  - scripts/test-site.sh
  - src/lib/test-site.ts
  - src/lib/env.ts
  - src/db/client.ts
  - src/app/layout.tsx
  - next.config.ts
  - vercel.json
last_verified: 2027-01-01
---

# The test site

A second shop on the internet, at `https://metsanilo-test.vercel.app`, where 3 to 5 customers try a new look on their own phones before the real shop shows it ([#1148](https://github.com/ttran1410/metsanilo-platform/issues/1148), [ADR-0026](../decisions/0026-staff-try-a-look-with-a-cookie.md)). It is its own Vercel project and its own Turso database, both called `metsanilo-test`, with made-up data only. Nothing you do there reaches the real shop.

Keep it until after the release: the cookie pop-up and the last check of everything are tried there too.

Only the owner runs the steps on this page. Nobody has run them yet: the script is tested against stand-in commands, not against Vercel or Turso.

## Set it up

You need the repository on your computer, and once per computer:

```bash
vercel login
```

```bash
turso auth login
```

Then, from the repository folder, get the newest code (do this before `setup` and before every `update`, or you run an old copy of the script):

```bash
git switch main && git pull --ff-only
```

```bash
bash scripts/test-site.sh setup
```

It takes a few minutes and asks three things:

1. **Continue?** Answer `y`.
2. **A password for the test admin**, twice. The sign-in name is `admin@example.com`. Choose a new password, not the real shop's, and save it in your password manager.
3. **A phone number** for the shop's call buttons. Type yours if testers may call it, or press Enter for none.

It ends with `Done.` and the two addresses. Running it again is safe: it keeps the test shop's data and admin password, and saves the settings again.

## After the first setup

Sign in at `https://metsanilo-test.vercel.app/admin`.

- [ ] Open **Storefront**, then **Look and theme**, and publish **Sato**.
- [ ] If testers should try them: switch on the chat (Settings, **Website chat**) and the waiting list (Settings, **Storefront**, Pages, **Waiting list**).
- [ ] Add a small size for the berry in the catalogue, so that testers see the same choices as in the real shop.
- [ ] Open the shop on your own phone, without signing in to Vercel. It must show the line "Test shop. Orders are not real."

Photos do not work until the project has its own file store. Only if you need them: in Vercel, open Storage, create a **new** Blob store, connect it to `metsanilo-test` (never the real shop's store), then run `update`.

## What to tell testers

- This is a test. No berries are reserved and nobody will call.
- Type a made-up name and a made-up phone number.

## Update it

After a fix is merged, put the newest `main` on the test site:

```bash
git switch main && git pull --ff-only
```

```bash
bash scripts/test-site.sh update
```

It applies new migrations to the test database and publishes. The test shop's data stays.

The test site's database key lasts one year. To renew it, run `setup` again.

## Remove it

Do this when you no longer need the test site. Everything in it is gone for good.

```bash
vercel project rm metsanilo-test
```

```bash
turso db destroy metsanilo-test
```

Read the name before you confirm: it must end in `-test`. If you made a file store for photos, delete that store in Vercel too.

## What the script does

It works in a temporary copy of `origin/main`, so your own folder stays linked to the real project and [releases](release.md) work as before. It reads no `.env` file and prints no secret.

| Step | `setup` | `update` |
|---|---|---|
| Create the database and the Vercel project, if missing | yes | no |
| Apply migrations to the test database | yes | yes |
| Fill an empty database with the made-up shop ([seed](environment.md#seed-and-provisioning-variables)) | yes | no |
| Save the project's [settings](environment.md#runtime-variables) in Vercel | yes | no |
| Publish, then check health and that search engines are refused | yes | yes |

## How the test site differs

The code knows the test site by its `BETTER_AUTH_URL` and its address (`src/lib/test-site.ts`):

- `/api/health` accepts that address only with a `metsanilo-test` database, and no connection is opened to any other remote database.
- Every page starts with "Testikauppa. Tilaukset eivät ole oikeita. Test shop. Orders are not real."
- Every answer tells search engines not to list it.

Sign-in, permissions and everything else work as in the real shop.

## If something is wrong

| You see | Do |
|---|---|
| `STOP: Sign in to …` | Run the sign-in command it names, then the script again |
| `STOP: Vercel linked another project` | Nothing was changed on it. Send the message to the developer |
| The site does not show the new version as healthy | In Vercel, open `metsanilo-test`, Settings, Domains. If `metsanilo-test.vercel.app` is not listed, somebody else has the name: ask the developer to change the address in `src/lib/test-site.ts` and `scripts/test-site.sh` |
| The admin sign-in fails after `setup` stopped half-way | [Remove](#remove-it) the test database and run `setup` again |
| You forgot the test admin password | [Remove](#remove-it) the test database and run `setup` again |
