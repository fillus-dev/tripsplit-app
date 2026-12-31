# Privacy

The FillSplit app is made by Fill us (Norway, org.nr 939 045 597, registered in Foretaksregisteret, not VAT-registered). Contact: post@fillus.no. The business address is on [fillus.no](https://fillus.no).

- **Groups on your phone** stay on your phone. Fill us never receives them.
- **Receipts** are read on your phone by Apple's text recognition, and on some phones by Apple's on-device language model. The photos are not sent anywhere for reading.
- **Receipts on the web page** are read in your browser. The first time, the page downloads the reader (PaddleOCR) from split.fillus.no. The photo is not sent anywhere for reading. If you save the bill, the photo is stored encrypted with the group. The number of free readings used this month is kept in the browser and at the relay, see below.
- **Corrections**: when you correct a name on a receipt, the app remembers it on your phone for the next receipt from the same shop. You can clear this in Settings.
- **Groups shared with friends** are encrypted on your phone before they are sent, also the photos and the text of notifications. The key is only in the invitation link, and in the iCloud Keychain of those who have joined. Fill us cannot read the groups. Everyone with the link can read and change the group, so send it only to people you trust. See below for what we do store.
- **Groups on a server of your own** are only used if you connect one. Then your name, phone number, bills and photos are stored on that server, and whoever runs it is responsible for them.
- **Exchange rates** for groups on your phone come from api.frankfurter.dev. Only the two currencies are sent; like every website, it sees your IP address.
- **The subscription** is handled by Apple. The app only learns whether it is active. The number of free readings used this month is kept on your phone.
- No ads, no tracking, no analytics.

## Groups shared with friends: what Fill us stores

Fill us (Norway) is responsible for the relay at split.fillus.no, which passes the encrypted groups on.

| What | Why | How long |
|---|---|---|
| The encrypted group and its photos | So that your friends get them | Until somebody chooses "Delete for everyone", or nobody has opened the group for two years |
| For each phone that wants notifications: its address at Apple or at the maker of the browser, a random number for the phone, the number of the person in the group (not the name), and which notifications it wants | To send the notifications | Until notifications are turned off, or the group is left or deleted on that phone |
| For each person who has receipts read on the web page: the number of the person in the group (not the name), the month and how many readings | So that the free readings cannot be started again by clearing the browser | Until the night after the month ends, or until the group is deleted for everyone |
| When the group was last opened (the date) | To delete groups that nobody uses | As long as the group |

After "Delete for everyone" only an empty mark stays for 90 days, so that the other phones can say that the group is gone. Backups of the database are gone after at most seven days. Your IP address is used to stop attacks, and we do not save it.

- **Legal basis:** we need this to deliver the service you ask for (GDPR article 6(1)(b)). Sharing is optional, and so are notifications.
- **Who helps us:** Cloudflare runs the relay for us, and the database is in the EU. Notifications go through Apple, or through the maker of the browser, such as Google or Mozilla. They see that a phone gets a notification, but not what it says. These companies may handle such technical data outside the EEA.
- **Your rights:** you can see, correct, take out and delete everything in the app or on the web page. We cannot see who a group belongs to, so we can only help with a group if you send us its number at the relay (GDPR article 11). You can complain to the Norwegian data protection authority, [Datatilsynet](https://www.datatilsynet.no).
