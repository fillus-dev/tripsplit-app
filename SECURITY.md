# Security

Found a hole? Please write to post@fillus.no before you tell others.

- A server only reads them when its owner sets `AI_PROVIDER`, and then the photos go to the reader that the owner chose.
- What is on a server is visible to the members of the group and to whoever runs that server.
- A PIN has six digits, so the server limits the number of tries. Use HTTPS as soon as others can reach your server.
- Behind a proxy, set `CLIENT_IP_HEADER`, and only when nobody can go around the proxy. Otherwise the limit for each address does not work.
