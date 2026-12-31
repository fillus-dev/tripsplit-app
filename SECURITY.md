# Security

Found a hole? Please write to post@fillus.no before you tell others.

- A server only reads them when its owner sets `AI_PROVIDER`, and then the photos go to the reader that the owner chose.
- What is on a server is visible to the members of the group and to whoever runs that server.
- A PIN has six digits, so the server limits the number of tries. Use HTTPS as soon as others can reach your server.
- Behind a proxy, set `CLIENT_IP_HEADER`, and only when nobody can go around the proxy. Otherwise the limit for each address does not work.

## Shared groups

- The link holds 32 random bytes. The name of the group at the relay, the password for it and the AES-256-GCM key are made from them with HKDF. The part of a link after `#` is not sent to the server.
- The relay sees sizes, times, IP addresses, the numbers of the people who get a notification, and its kind (bill, payment or reminder). It sees no names, amounts, titles or photos.
- Everyone with the link has the same rights, also to delete the group. "Change the link" encrypts everything again with a new key and deletes the old group. Whoever has already read something still has it.
- On Android the web page itself comes from the server. Whoever controls split.fillus.no could change the page so that it leaks the key. The app does not have this weakness.
