# Outreach Assistant for LinkedIn

<img src="icons/icon128.png" alt="Outreach Assistant icon" width="72" height="72">

Draft personal LinkedIn messages in a Chrome side panel. Review the profile details, choose a draft, and insert it into LinkedIn. **You decide whether to send it.**

![Version](https://img.shields.io/badge/version-4.0.0-blue) ![Chrome extension](https://img.shields.io/badge/Chrome-Manifest%20V3-green) ![Build](https://img.shields.io/badge/build-not%20required-lightgrey)

## ✨ What it does

- Reads the LinkedIn profile you have open and shows the details it plans to use. You can edit or exclude them before drafting.
- Creates three ranked drafts for a connection note, message, or InMail, depending on the available channel.
- Offers local drafts by default, or optional Gemini and Claude drafts with your own API key.
- Lets you adjust and edit a draft, then inserts it into LinkedIn's compose box. **It never clicks Send.**
- Keeps your settings and recent drafts in this browser.

## 🚀 Install and launch

This repository contains the extension itself. There is no installer, npm command, or build step.

1. On this GitHub repository, click **Code → Download ZIP**.
2. Extract the ZIP to a folder you want to keep. The extracted folder must contain `manifest.json` at its top level, alongside `background.js` and `sidepanel.html`.
3. In **desktop Chrome**, open `chrome://extensions` and turn on **Developer mode** in the upper-right corner.
4. Click **Load unpacked** and select that extracted folder **containing `manifest.json`**. Select the folder, not the ZIP file or an individual file.
5. Open a LinkedIn profile at `linkedin.com`, then click the **Extensions** puzzle icon in Chrome's toolbar and choose **Outreach Assistant**. You can pin it for easier access. Its side panel opens next to the page.
6. Complete or skip the short setup about yourself. Review the profile details, choose a purpose and channel, and generate a draft.

If you cloned this repository with Git, start at step 3 and select the cloned project folder in step 4.

> **After downloading an update:** replace the project files, click **Reload** on the extension card at `chrome://extensions`, and refresh the LinkedIn tab. If you downloaded a new ZIP into a different folder, load that folder and remove the old extension entry to avoid duplicates.

## ✍️ Compose a message

1. **Review the person.** The panel shows their name, headline, connection status, and the profile facts it will use. Edit or untick anything inaccurate. LinkedIn may load lower sections only after you scroll; use **Load more details** if needed.
2. **Choose your message.** Select a purpose such as Connect, Job, Referral, Hiring, Collaborate, Follow-up, Thank you, or Custom. The panel indicates which sending channels are available. Add your own context and choose a tone.
3. **Review the drafts.** Pick from three ranked versions, adjust the wording, or edit it directly. Click **Insert into LinkedIn** to fill the relevant note or message box, then review it in LinkedIn before sending.

For connection notes, the panel uses the character limit shown by LinkedIn. Channel availability also depends on the recipient's connection status and LinkedIn's current interface.

## 🤖 Draft engines

| Engine | Setup | Data sent to the provider |
| --- | --- | --- |
| **Local drafts** (default) | None; works offline | None |
| **Gemini** | Add your Google API key in **Settings → AI engine** | The profile details you selected, your profile, message context, and writing preferences |
| **Claude** | Add your Anthropic API key in **Settings → AI engine** | The same selected information |

Before the first AI draft, the panel shows what it will send. AI requests go directly from the extension to the selected provider; this project has no backend server. Provider usage may be subject to the provider's limits or charges. API keys and settings are stored locally in Chrome.

## 🔒 Privacy and permissions

| Permission or site access | Why it is used |
| --- | --- |
| `linkedin.com` | Read the open profile and insert a draft when you request it |
| `api.anthropic.com`, `generativelanguage.googleapis.com` | Contact the optional AI provider if you configure its key |
| `storage` | Save your profile, settings, drafts, and recent history on this device |
| `sidePanel`, `activeTab`, `scripting` | Open the panel and interact with the active LinkedIn tab |

The extension requests no browsing-history permission. It includes no analytics or account system. In **Settings → Privacy & data**, you can export or delete its locally stored data. Résumé PDFs are read on your device; you review any extracted highlights before saving them.

## 🛠️ Troubleshooting

| Problem | What to try |
| --- | --- |
| **Load unpacked** cannot find the extension | Extract the ZIP first, then select the folder whose top level contains `manifest.json`. |
| The panel does not open | Click the extension through Chrome's **Extensions** menu; make sure it is enabled at `chrome://extensions`. |
| “Couldn't read this profile” | Open an individual LinkedIn profile, scroll to the top, and click **Try again**. |
| Profile sections are missing | Click **Load more details**; LinkedIn loads some sections as you scroll. |
| The insert step cannot find the box | Open the relevant LinkedIn note or message box and try again. The panel can offer page details for diagnosing a layout change. |
| Gemini rejects the key | Copy the complete key from its provider page and use **Test & save** in Settings. |
| Changes are not visible | Reload the extension at `chrome://extensions` and refresh the LinkedIn tab. |

LinkedIn changes its interface, so profile reading and insertion may need updates when its page structure changes. Drafts and history do not sync between browsers or devices.

## 📁 Project structure

```text
manifest.json          Chrome extension manifest and permissions
background.js          Opens the side panel from the toolbar icon
sidepanel.html          Panel markup
sidepanel.css           Panel styles
sidepanel.js            Compose, Recent, Settings, and setup flows
content/                LinkedIn profile reader and draft inserter
lib/                    Storage, channels, local drafts, ranking, AI, résumé parsing
icons/                  Extension icons
vendor/                 Bundled pdf.js files
```

LinkedIn is a trademark of LinkedIn Corporation. This project is not affiliated with or endorsed by LinkedIn.
