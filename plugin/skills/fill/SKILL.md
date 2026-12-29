---
name: fill
description: "Sign a browser in to a site with `codello fill`: the user approves on their phone and the browser extension fills the login form, so the password never reaches you. Use when a task needs a page behind a login (a bank, a dashboard, a vendor portal) and you drive a browser, when you are about to ask the user for a password, a sign-in code, or to log in by hand, when a site asks for a one-time or 2FA code, when a checkout page asks for a credit card, or when `codello fill` printed an error, `fill_failed`, `expired`, or `cancelled`."
---

# Sign a browser in with `codello fill`

`codello fill` asks the user to approve a sign-in on their phone. When they approve, the Codello Credential Relay extension in the browser fills the username and password from their Keychain or Bitwarden vault. You never see the password, so never ask the user for one, and never type one yourself.

## Run it

Start it in the background, then load the login page, or reload it if it is already open. A page that finished loading before the request opened is not shown on the card, so it has to load again.

```bash
codello fill --site https://bank.example --reason "Download the September statement" &
```

- `--site` takes an origin or a URL. Codello keeps only the scheme, host, and port, and fills only a page on exactly that origin.
- `--reason` is one line the user reads on the card. Say what you are signing in to do.
- Before you run it, look in the notes or docs that govern this work for a saved login ID for this account, and pass it as `--login <id>`. The card then names that one login, and the user approves without picking. See [Record which login was used](#record-which-login-was-used).
- Without an ID, pass `--username <name>` when you know which account to use. Without either, a site with several logins lists them on the card and the user picks one. With more than 12, the card offers only the login saved for that exact address, or the command fails and asks for `--username`. `--login` and `--username` can't be combined.
- `--browser local` is the browser on this computer; `--browser sandbox` is this session's sandbox browser container. The default, `auto`, picks the sandbox when the session has one.
- `--timeout <seconds>` sets how long it waits for the approval: 120 by default, at most 600.
- `--deadline <time>` ends every approval window by that time, as a duration such as `10m` or an ISO 8601 time, including the new window that opens after the user unlocks their vault. Use it when the sign-in stops being useful at a known time, such as a login page whose session times out or a texted code that expires; set it to when that happens. It only shortens a window, never lengthens it past `--timeout`. Leave it out of an ordinary sign-in. `--time-sensitive` changes nothing here, because a sign-in card already sends a Time Sensitive push.

Wait for the command to finish. After the user approves, it keeps waiting until the browser reports the fill, at most about a minute. `ok` means the form was filled and submitted (for a passkey, that the passkey prompt was answered), not that the site accepted the sign-in, so check the page yourself.

| Output | Exit code | What to do |
|---|---|---|
| `ok` | 0 | Check that the page is signed in. If stderr names the saved login used, [record its ID](#record-which-login-was-used). Read the rest of stderr: Codello may have filled the sign-in code too, or may still be watching the tab for a code page. If the site asks for a code that Codello did not fill, see [Fill a sign-in code](#fill-a-sign-in-code). If stderr says Codello can't report whether the fill ran, the host is older or restarted after the approval: leave the tab on that page, wait about 30 seconds, then check it, and if the fields are still empty, tell the user. |
| `fill_failed` | 6 | The user approved, but the extension didn't sign in. Stderr names the reason and says whether anything was filled. Tell the user the reason, and don't run `codello fill` again for that page unless they ask you to. |
| `denied` | 3 | The user said no. Don't ask again for this task unless they tell you to. |
| `expired` | 4 | Nobody answered in time, or the `--deadline` passed. Its stderr says whether the user was asked and how the card reached them. If stderr says the expired card stays with an **Ask again** button, post no other card, task, or question about it, and don't run it again yet: finish any work that doesn't need the sign-in, then end your turn. The user's tap sends you a prompt to run it again. Otherwise tell the user, and run it again only if the task still needs it. Each time you run it again, set a new deadline if it had one, and reload the login page or have the site send a new code. |
| `cancelled` | 5 | Read stderr: the relay was turned off, the session closed, Codello restarted, or no page reached Codello (see below). |
| an error | 1 | Read the message and do what it names, as below, but never run `codello restart` or update Codello for any of these errors, even when the message says to: that is the user's call. If it says the host is older than this CLI and can't set a deadline, nothing was asked: run it again without `--deadline` if the sign-in can still be useful, saying in your reply that it has no deadline. |

## Record which login was used

After the user approves, stderr names the saved login that was used by its ID: `Saved login used: <id>`, or `Used the saved login you passed: <id>` when it is the one you passed. It does this after `fill_failed` too. The ID is not a secret, and it contains no username or password.

- **Always record the ID**, in the notes or docs that govern this work, with the site and a few words on whose or which account it is, such as "John's MyChart". Check the signed-in page first: the user can pick the wrong login, so label the ID with the account the page shows. If you can't tell whose it is, say what you signed in to do. Don't record it only in this conversation: the next session can't read that.
- **Pass it the next time**, so the user doesn't have to pick the same login again:

  ```bash
  codello fill --site https://mychart.example --login <id> --reason "Download John's lab results" &
  ```

- **Match the ID to the person or account the task is about.** When the notes have no ID for that account, run it without `--login`, and with `--username` if you know it. Never pass another account's ID.
- **Replace an ID that Codello doesn't find.** The card lists the site's logins again and the user picks one. Record the ID that stderr then prints in place of the old one. If stderr says the login they approved has no ID, do what it says about the old one. With `--passkey`, or when the site has more logins than a card can list, the command fails with an error instead of listing them: run it again without `--login`, with `--username` if you know it, and replace the old ID with the one it prints.
- **Remove an ID that signs in to the wrong account, or that the site refuses.** The card for that ID lists no other login, so the user can only deny it. Delete the ID from the notes, tell the user, and leave `--login` out the next time you sign in to that account.
- `--login` also works with `--code` and `--passkey`, and takes the ID that `codello vault save` prints. Some logins have no ID to report; then stderr names none, and there is no new ID to record.
- If the command says the host is too old for `--login`, or that `--login` is an unknown option, run it again without `--login`, with `--username` if you know it. Keep the recorded ID.

The user still approves every sign-in on their phone.

## When it fails at once

For the local browser, Codello checks the browser before it waits and fails within seconds when the browser can't fill the page. The message names the one step that is missing and ends with `Then run codello fill again`. The steps it can name:

- **The extension isn't loaded in any browser profile, or is off.** The user loads it once from the folder the message names: `brave://extensions`, turn on **Developer mode**, **Load unpacked**, pick the folder. You can't do this for them; ask them with the folder path from the message. On their Mac, `codello credential-relay install` also prints the folder and the steps.
- **The extension is loaded from a folder Codello doesn't update.** The message names the folder the browser uses and the one Codello keeps current. The user removes the extension at `brave://extensions` and loads it again from Codello's folder. Reloading the old copy doesn't help, and this step counts even when the old copy has the site enabled.
- **The native host isn't registered with that browser.** The user runs `codello credential-relay install` at their own terminal, then quits the browser completely and opens it again.
- **The site isn't enabled.** The user clicks the Codello Credential Relay toolbar button, enters the origin under **Site**, clicks **Enable**, and allows access in the browser's prompt.
- **Bitwarden isn't set up, or is signed out.** The user runs `codello credential-relay bitwarden login` at the computer.
- **No credential item for the site.** Codello found no saved login that it can offer for that origin. Tell the user which origin you asked for, and the username if you passed one; don't guess another one.
- **"Left out for this site" in an error or after `cancelled`.** The user has a login for the site, but a setting or its saved address keeps Codello from offering it. Never say they have no login. Tell them what the message says hid it. After they change the login in Bitwarden, they lock and unlock Bitwarden in Codello, which reads the vault again. Then run `codello fill` again.

Ask the user for the step with `codello task` (a step by hand at the Mac), quoting the step the message gave. When they're done, run `codello fill` again. Don't loop on it while the step is still missing.

A line that says saved logins were left out, printed while the request is open, is not a failure. Carry on with the sign-in, and post no task about it. The card tells the user what hid those logins. Act only if the user says the login they wanted is missing: run `codello fill` again with `--username <name>` when the card says it was saved for another address, and otherwise ask them to change the setting the card names.

The check reads only Brave, Chrome, and Chromium. When the user says the extension works in another Chrome-family browser, such as Edge, Vivaldi, or Chrome Beta, or that its native host is registered for the whole computer, run `codello fill` again with `--skip-browser-check`. Don't pass it to get past a step the user hasn't done.

## Fill a sign-in code

Never ask the user for a one-time code in the chat, and never type one yourself. Codello fills it without you seeing it.

- **After a password fill.** When the login the user approved holds the site's authenticator key, Codello fills and submits the code page in the same tab for 3 minutes after the password. Stderr after `ok` says whether it filled the code, found the page but couldn't fill it, or is still watching the tab. While it is watching, wait for the code page; don't reload it.
- **Any other code.** When the page asks for a code that Codello didn't fill, start this in the background right away. Don't reload a code page that loaded in the last 3 minutes, because Codello offers it as it is; when stderr says to reload the page, do so:

  ```bash
  codello fill --site https://bank.example --code --reason "Finish signing in to download the statement" &
  ```

  When the site first asks where to send the code (text or email), start `codello fill --code` before you click **Send**. The user enters the code on their phone, or picks the code from Bitwarden, and the extension fills and submits it. The outputs and exit codes are the same as for a password fill; `ok` means the code was submitted, not that the site accepted it, so check the page. One exception to the `fill_failed` row: when stderr says to run `codello fill --code` again, as it does when the host lost an approved code request, run it once more. `--code` can't be combined with `--passkey`.

If `codello fill --code` says the host is too old for `--code`, tell the user that their host needs an upgrade and `codello restart`, and post `codello task "Enter the sign-in code in the browser on <origin>" --where mac` so they finish the sign-in themselves. Never ask for the code, and never accept or type a code the user sends in an answer.

## Fill a payment card

When a checkout page asks for a credit card and the user asked you to buy something, never ask for the card in the chat, and never type one yourself. Start this in the background, then open the checkout page and choose to pay by card if the page asks. If the checkout page is already open, leave it open and [don't reload it](#a-checkout-page-that-is-already-open):

```bash
codello fill --site https://shop.example --card --reason "Buy the water filters, \$42.10" &
```

- Put what you are buying and the total in `--reason`. The user picks one of their saved Bitwarden cards and approves on their phone.
- `ok` means the card is in the page. Nothing was submitted. Fill in the billing address and whatever else the page needs, check the total, and ask the user before you place the order, unless they already told you to buy this at that price or [approved the payment with the card](#ask-for-the-card-and-the-payment-together). If the total is higher than they agreed to, ask first.
- A field the saved card has no value for, such as a missing security code, stays empty and the command still ends `ok`. If the site then says a card field is missing, ask the user to add that value to the card in Bitwarden, and run the command again, with the same payment options if you used them.
- Never read the card fields back: no script that reads their values, and no attempt to unmask them. To check the page, look for the site's own error messages.
- Record the card ID from stderr as you do for a login, with which purchases it is for, and pass it as `--login <id>` with `--card` next time. `--card` can't be combined with `--code`, `--passkey`, or `--username`.
- On `fill_failed`, read whether stderr says that nothing was filled or that the outcome is unknown. When it is unknown, check the page before you do anything else, and never place the order on a guess.
- If stderr says the card fields are in the payment provider's frame, the user clicks **Enable card payment frames** on the extension's options page. Ask with `codello task`, then run the command again.
- If stderr says that the push notification reached no device, ask the user to open this session in Codello. The request appears by itself. If stderr says that no connected Codello app can show the request, the host is older and that can be wrong: the push may have reached the user's phone, so don't repeat it to them as the reason. Keep waiting for the command to finish.
- If the command says the host is too old for `--card`, or that `--card` is an unknown option, tell the user that their host needs an upgrade and `codello restart`, and post `codello task "Enter the card in the browser on <origin>" --where mac` so they enter it themselves.

When a payment card request expires, follow the `expired` row in the table above, with one difference: leave the checkout page open instead of reloading it. The user's tap on **Ask again** sends you a prompt to run `codello fill --card` again. If stderr doesn't say that the request stays with **Ask again**, as on an older host, tell the user, and run it again only if they still want the purchase.

### Ask for the card and the payment together

When you can read the final total before you ask, one approval can cover the fill and the payment. Add all three options:

```bash
codello fill --site https://shop.example --card --reason "Buy the water filters" \
  --pay-to "Example Shop" --total "42.10 USD" \
  --click "I agree to the terms checkbox" --click "Place order button" &
```

- `--pay-to` is who gets the money, as the page names it.
- `--total` is the most you will pay, with a dot for decimals and a three-letter currency code. Include card fees, tax, and tip. Never add a guess. When a fee appears only after the card is filled, include it only if the site states the amount or the rate beforehand, and say so in `--reason`.
- `--click` names what you will click after the fill, in order, up to 5, with the one that pays last. Name each control as the page labels it.
- Leave all three out when you can't work out the exact total. The approval then covers the fill only.

`ok` alone doesn't mean that you may pay. Read stderr:

- **It says the user also approved one payment.** Follow it exactly. Codello can't check the page's total or stop you, so the check is yours: read the page before the last click. If the page shows a higher total, another currency, or another payee, or needs a click you didn't list, stop and run `codello fill --card` again with the new values.
- **It says the approval doesn't cover paying.** The user's app or host is too old to show the payment. Ask with `codello decide` before you place the order.

A fill that ends `fill_failed`, or with any outcome other than `ok`, covers no payment, even if the card fields look complete.

The approval covers one payment. It also ends if you run `codello fill --card` again or start the checkout over, so pass all three options again on a new run and go by the new answer only. Click the control that pays once. If the payment is declined, or you can't tell what happened, don't click it again and don't reload the page: find out whether the payment went through, tell the user, and get a new approval before another attempt.

If `--pay-to` is an unknown option, the CLI is older. Leave the three options out, and ask before you pay.

### A checkout page that is already open

A checkout page is often the answer to a form post, and reloading it can start the checkout over. Never reload it, even when stderr says to, as an older host does. Start `codello fill --card` in the background and leave the page open. The extension usually brings a page that loaded in the last 3 minutes to the request within seconds. If the page is older than that, or 3 other tabs have loaded a page since, run this in the page right after you start the command. Otherwise, run it if stderr says that no checkout page has reached Codello yet, that the page is no longer on the approval card, or that you should load or reload the page. This call brings the page to the request and doesn't reload it:

```js
history.replaceState(history.state, '', location.href)
```

When the extension is too old, wait until the user has reloaded it before you run the call. A sandbox browser whose image was rebuilt has no page open, so load the checkout page there.

If the request ends `cancelled` because no checkout page reached Codello, do both steps again.

## When no page reaches Codello

For the local browser, a request that no page on the site reaches within 45 seconds ends `cancelled`, before the user is asked. Its stderr says what to check:

- The tab is on the site itself, not a redirect to another origin. Navigate to the origin you passed, or run `codello fill` again with the origin the login page is on.
- The page loaded after the request started. Reload it right after you start `codello fill`, unless it is [a checkout page](#a-checkout-page-that-is-already-open). For a code page, reload it and run `codello fill --code` again.
- The extension is loaded in the browser you drive. A browser an automation tool starts with its own profile doesn't have it unless it was loaded there.
- When stderr says the extension hasn't spoken to Codello, the user clicks **Test connection** on the extension's options page. If it says `Specified native messaging host not found`, they run `codello credential-relay install` and quit and reopen the browser.

## Rules

- Never ask the user to paste a password or a card number into the chat, and never read one from the Keychain or Bitwarden yourself.
- One request at a time per site. When two sessions sign in to one site at once, pass `--tab <id>` so each grant goes to its own tab.
- After an approved fill, the grant is used once. To sign in again later, run `codello fill` again.
