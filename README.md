# Subkeeper

Finds your subscriptions automatically. Connect a bank once and it shows what renews, what it
costs, what went up in price and what you pay for twice.

**This is a dummy version.** The bank is simulated and its transactions are made up. Don't
connect real accounts until the "Before real users" list below is done.

## Run it

Needs Node 22.13 or newer. There is nothing to install.

```
npm start        # then open http://localhost:3000
npm test
```

To turn on the AI, copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY`.

## How it works

1. **Connect.** The user approves access on the bank provider's screen. The app gets a
   read-only token, never a password.
2. **Detect** (`src/detect.js`). Plain maths groups charges by merchant and looks for a steady
   rhythm and price. This decides every amount and date.
3. **Identify** (`src/ai/`). Known merchants match a built-in list. Unknown ones go to Claude,
   which returns a name, a category and whether it is a subscription. If the AI is off or
   unsure, the user gets one yes/no question.
4. **Stay current** (`src/sync.js`). Every connection is checked again every six hours.

## Security

| Risk | What the app does |
| --- | --- |
| Stolen database | Bank tokens and subscription details are encrypted with AES-256-GCM, tied to their owner. Emails and bank names are not encrypted. |
| Leaked spending history | Raw transactions are never written to disk. |
| Private data reaching the AI | Transfers, payroll and loans are dropped. Numbers, codes and emails are stripped. Amounts and dates are never sent. |
| Stolen passwords | scrypt hashing, with limits on repeated guesses. |
| Stolen sessions | HttpOnly, SameSite=Strict cookies. Only a hash of each session token is stored. |
| Requests from other sites | Origin check and JSON-only requests. |
| Script injection | Strict content security policy. All text is inserted as text, never HTML. |
| Compromised packages | No third-party packages. |

## Before real users

- Write a real provider in `src/bank/` (see the interface in `src/bank/index.js`).
- Run behind HTTPS with `NODE_ENV=production`, and keep `ENCRYPTION_KEY` in a secrets manager.
- Rate limits use the connecting address. Behind a proxy that is the proxy's address, so limit
  sign-ins there too.
- Add email verification, password reset and two-step sign-in.
- Get a privacy policy, a legal review and an outside security test.

## Known limits

- A yearly subscription is found after its second charge, a monthly one after its third.
- Variable bills such as electricity are left out on purpose.
- It tells you where to cancel but doesn't cancel for you.
- Amounts are assumed to be in Canadian dollars.
