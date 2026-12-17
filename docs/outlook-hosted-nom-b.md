# Hosted NOM B Outlook add-in

The Outlook pane reads the current email only when the user requests it. The user chooses the email body or one ordinary PDF attachment and sees the PDF before continuing. The body uses Outlook's plain-text representation, including quoted lines. Images and formatting are omitted. Body text that the PDF font cannot render requires an attachment. Both sources use the filing API's 512 KiB limit.

On continuation, the pane verifies the current Outlook item again and checks the reviewed bytes. It sends the PDF to a same-origin Office dialog with exact origin, attempt, length and checksum checks. FCOS sign-in and filing authorization stay in that dialog. The pane does not receive an FCOS access token. There is no mailbox-wide permission, automatic upload, email sending or Salesforce grant change.

The dialog uses the existing FCOS filing gate and record-level authorization. Choose a verified NOM B destination, review the version and received-status effect, then explicitly file. If the result is unknown, check the original filing instead of resubmitting it. Preview and Production remain default-off until separately authorized.

After protected staging, verify the exact Preview URL from the release receipt and generate a sideload manifest from the same checkout.

```sh
node scripts/render-outlook-nom-b-manifest.mjs <verified-preview-origin> <new-manifest.xml>
```

Install only in the dedicated Outlook pilot mailbox for hosted verification. Use the two synthetic messages, review both sources, and verify that the dialog displays the filing-disabled state. Keep the staged write restriction in place. The private DEVEE rollback host and its certificate, mailbox IDs, and temporary Salesforce configuration are excluded from the hosted build.
