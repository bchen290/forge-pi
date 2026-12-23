# forge-pi

Adds the models on a private home server ("forge") to [pi](https://pi.dev). It only works for people the owner has given access.

```
pi install git:github.com/bchen290/forge-pi
```

Start pi, then:

1. `/login forge-online` and sign in in the browser.
2. `/model` and pick one marked **(forge online)**.

New models appear by themselves. `pi update --extensions` gets a newer version of the extension.

Good to know:

- The first message after a quiet spell is slow, because the model has to load.
- Everyone shares one CPU, so requests may wait for each other.
- pi keeps your sign-in in `~/.pi/agent/auth.json`. Don't share that file. This repository holds no keys.
- pi runs on your computer, with your files. Only what pi sends to the model reaches the server.
