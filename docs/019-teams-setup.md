<!-- Owns the setup of a Microsoft Teams Source: what haumea needs from Azure, the commands, the Policy and the limits. -->

# 019 Teams setup

This document tells how to connect haumea to Microsoft Teams. haumea talks to Teams as a bot of the Azure Bot
Service: Teams sends each message to haumea's route, and haumea answers through the Bot Connector.
The kind is described in [009 Sources and tool servers](009-sources.md), section 4. Its code is `sources/teams/`.

**The `teams` kind has not run against a real Teams tenant yet** ([004 Roadmap](004-roadmap.md), section 2). Its
translation of activities, its token check and its sender are tested with recorded data
(`sources/teams/test/teams-route.test.ts`). The steps in Azure below say what haumea needs; the names of the
pages in the Azure portal can differ from the words here.

## 1 What you need

| From Azure                                                                               | Setting of the Source | What haumea does with it                                                                   |
| ---------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------ |
| An Azure Bot resource of the type **single tenant**, with the Microsoft Teams channel on |                       | haumea supports a single tenant only.                                                      |
| The Microsoft App ID of the bot                                                          | `appId`               | The audience that each incoming token must have, and the client id for haumea's own token. |
| A client secret of the bot's app registration                                            | `appPassword`         | haumea gets its token for the Bot Connector with it.                                       |
| The id of your Microsoft Entra tenant                                                    | `tenantId`            | haumea drops each message of another tenant, and asks this tenant for its token.           |
| A public HTTPS address that reaches haumea's Sources' port                               |                       | The messaging endpoint of the bot.                                                         |

haumea must be reachable from the internet for Teams, on the route of the Source only. Put a proxy with TLS in
front of the Sources' port (`http.port`, default 3978) and let `POST /sources/<id>` through
([018](018-security.md), section 6). haumea must also reach `login.botframework.com` (the keys that sign the
tokens), `login.microsoftonline.com` (its own token) and the service URL of your Teams region.

## 2 Add the Source

```sh
haumea source add teams ops
```

```text
Added the teams Source ops. Changed the Policy in /home/you/.config/haumea/haumea.json: it has a part for the Source ops now. A haumea that runs serves it after its next start.
  haumea secret set OPS_APP_ID
  haumea secret set OPS_APP_PASSWORD
  haumea secret set OPS_TENANT_ID
Set the messaging endpoint of the Azure Bot to https://<your host>/sources/ops.
Nobody may ask for work on it yet: haumea policy allow ops <their id> [name]
```

The command writes this entry into the config, and an empty part for `ops` into the Policy:

```json
"ops": {
    "kind": "teams",
    "settings": {
        "appId": "env:OPS_APP_ID",
        "appPassword": "env:OPS_APP_PASSWORD",
        "tenantId": "env:OPS_TENANT_ID"
    }
}
```

1. Store the three values with the three `haumea secret set` commands.
2. In the Azure Bot resource, set the messaging endpoint to `https://<your host>/sources/ops`. To use another
   path, set `path` in the settings, such as `"path": "/api/messages"`.
3. Add the bot to the team or the chat in Teams, as you add any app of your organization.
4. Run `haumea doctor`, then start haumea.

## 3 Let people ask for work

Nobody can ask for work on a new Teams Source. Put each person on the allowed list:

```sh
haumea policy allow ops 00000000-0000-0000-0000-000000000001 "Oncall lead"
```

The id is the person's **Microsoft Entra object id**, a GUID. Find it in the Microsoft Entra admin center:
Users, the person, "Object ID". It is not the e-mail address.

What a message becomes:

| In Teams                                             | For haumea                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A person mentions the bot in a channel               | A request, addressed by a mention. Its row of the admission table is the id of the channel, such as `19:abc...@thread.tacv2`. |
| A person writes to the bot in a one-to-one chat      | A request, addressed directly. Its row is `direct`.                                                                           |
| A message in a channel that does not mention the bot | haumea gets it only where the bot receives every message (section 4).                                                         |
| A reply chain of a channel                           | One Thread.                                                                                                                   |
| A click on Approve or Deny of a card                 | The answer to that Approval. The Engine accepts it only from a person on the allowed list.                                    |

To let every person of one channel ask for work, give that channel a row in the admission table
([002](002-policy.md), section 2.3), in the dashboard's Settings or in the first Policy of the config:

```json
"ops": {
    "allowed": [{ "id": "00000000-0000-0000-0000-000000000001", "name": "Oncall lead" }],
    "bots": [],
    "admission": { "19:support-channel@thread.tacv2": { "unlistedAddressed": "explicit" } }
}
```

## 4 Channels where haumea reads every message

By default Teams sends the bot only the messages that mention it. With the resource-specific consent
permission `ChannelMessage.Read.Group` in the app's manifest, the bot gets every message of a channel. Tell
haumea which channels these are:

```json
"settings": {
    "appId": "env:OPS_APP_ID",
    "appPassword": "env:OPS_APP_PASSWORD",
    "tenantId": "env:OPS_TENANT_ID",
    "observedRows": ["19:support-channel@thread.tacv2"]
}
```

Only in a row of `observedRows` does a message that does not mention the bot count for the admission table. A
work rule of the Policy then says what haumea does with such a message, and the accept mode says whether it
acts or only records what it would do ([002](002-policy.md), sections 2 and 3).

## 5 What haumea checks on each request

1. The route reads the `Authorization` bearer token before it reads the body.
2. It verifies the token with the Bot Framework keys. The issuer must be `https://api.botframework.com`, and the
   audience must be the `appId` of the Source.
3. The `serviceUrl` claim of the token must be equal to the `serviceUrl` of the activity.
4. haumea drops an activity of another tenant, the bot's own messages, and each activity that is not a message.
5. It stores the Trigger, and only then answers `202`.

A request that fails step 2 or 3 gets `401`. A body that haumea cannot read gets `400`.

## 6 How haumea answers

- haumea posts a reply into the conversation of the message, as markdown. A text of more than 12000 characters
  goes out in parts.
- An Approval is an Adaptive Card with the buttons **Approve** and **Deny**.
- A reply that the Bot Connector refuses with a 4xx status (other than 408 and 429) parks: haumea does not send
  it again, and the dashboard shows it under the messages that did not go out. A timeout, 408, 429 or a 5xx
  status is tried again.
- The address of a Teams conversation, for a `notify` of another Source or for a destination, is the service
  URL and the conversation id with a line break between them, as in `haumea.example.json`:
  `"https://smba.trafficmanager.net/amer/\n19:alerts-channel@thread.tacv2"`.

## 7 Limits

- Single tenant only. A multi-tenant bot is not supported.
- haumea reads the text of a message. It does not read files, images or cards that a person sends.
- The first test against a real tenant is a next step of the roadmap ([004](004-roadmap.md), section 3.1): the
  token check, the reply, an Approval card, and a refused reply that parks.

## 8 When it does not work

| You see                                                                 | Look at                                                                                                                                   |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Teams shows that the bot did not answer, and the dashboard has no entry | The route did not get the request, or refused it. Check the messaging endpoint and the proxy, then `appId`: a wrong audience gives `401`. |
| An entry "This person is not on the allowed list of ops ..."            | Run the command that the entry names (section 3).                                                                                         |
| An entry "The message was not addressed to haumea ..."                  | Mention the bot, or add the channel to `observedRows` and to the admission table (section 4).                                             |
| A message under "messages that did not go out"                          | The Bot Connector refused the reply. Check `appPassword` and `tenantId`: haumea's token comes from them.                                  |

[016 Troubleshooting](016-troubleshooting.md) has the other messages.
