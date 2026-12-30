# PacketShala privacy policy

Last updated: 30 December 2026

PacketShala is a networking practice app. This policy covers all editions: the Windows app from the Microsoft Store, the Windows app downloaded from GitHub, and the browser version at [packetshala.github.io/app](https://packetshala.github.io/app/).

**In short:** PacketShala has no account, no advertising and no tracking. What you do in it stays on your computer. The exceptions are things that you start yourself: the AI assistant, Multiuser, and links with which you share a network.

## What is stored on your computer

- your projects, notes, lab and lesson progress, quiz results and practice time;
- the name, goal and exam date, if you type them in Settings (they are optional);
- your settings and the network you are working on;
- if a lab of your teacher asks for it: your name and roll number. They are in the result file that you save and send yourself;
- if you use the AI assistant: your chat with it and the API key you entered;
- a small log file with start times and errors.

This is kept in PacketShala's data folder on your computer. *Settings > App & updates* shows where it is. The developer of PacketShala cannot see any of it.

The API key is saved as plain text in the file `ai.json` in that folder. Do not give the folder to other people.

**Browser version:** all of this is kept inside your browser, in the storage of the page `packetshala.github.io`. There is no log file. The API key is saved there as plain text, so do not enter one on a computer that you share with other people. Another browser, another device or a private window does not see your data. It is deleted when you clear the data of this site, and Safari deletes it when you have not opened the page for seven days.

## When PacketShala uses the internet

**Browser version: opening the page.** The page and its files come from GitHub Pages. GitHub sees your internet address and which files your browser asks for, as every website does ([GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement)). Your browser keeps a copy of the files, so the page also opens without internet. Your projects, notes and progress are not sent.

**1. AI assistant (optional).** It works only after you choose a service, Google Gemini or Claude by Anthropic, and enter your own API key. Then PacketShala sends this from your computer straight to the service you chose, over an encrypted connection (the browser version offers only Google Gemini):

- your question and the earlier messages of the same chat;
- if *Include my network* is ticked: a text description of the network you are working on, with device names, addresses, cables and configurations, including any practice passwords typed into them. You can open this text in the chat to see exactly what was sent;
- your API key, so that the service knows you; and, when you open the AI settings or press *Test connection*, a request for its list of models or a short test question.

The developer of PacketShala does not receive this data. The service handles it under its own rules: [Google Privacy Policy](https://policies.google.com/privacy) and [Gemini API terms](https://ai.google.dev/gemini-api/terms), or [Anthropic Privacy Policy](https://www.anthropic.com/legal/privacy). On Gemini's free tier Google may use what you send to improve its products, so do not type personal information. Google allows only people aged 18 or older to use a Gemini API key.

*Translating selected text (Windows app).* When you select text, right-click it and choose *Translate (AI)*, the selected text is sent to the service of your AI assistant. *Google Translate* opens Google's page in your web browser with the selected text in the address. Nothing is sent before you choose one of them.

**2. Updates.** The browser version is updated when you open it. The Microsoft Store installs updates of the Store edition. The GitHub edition asks GitHub for the newest version only when you press *Check for updates*; GitHub then sees your internet address, as every website does ([GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement)).

**3. Links and reports.** Links open in your web browser. *Report* under an AI answer and *Report a problem* open a page on GitHub. Nothing is sent until you send it there yourself, and reports on GitHub are public.

**4. Multiuser (optional).** When you connect your network with that of a friend, the two computers talk straight with each other, encrypted. The other person gets the name that you typed there, your network with the practice passwords in it, and your computer's address (this is in the code that you send). No server of PacketShala is in between. Only if you tick *We are not in the same Wi-Fi or LAN*, PacketShala asks a public server of Google (`stun.l.google.com`) for your internet address; Google then sees this address ([Google Privacy Policy](https://policies.google.com/privacy)).

**5. Sharing a network as a link.** The network, with its practice passwords, is inside the link itself, in the part after `#` that browsers do not send to the website. Whoever has the link can open the network. The chat or e-mail program with which you send it handles it under its own rules.

PacketShala collects no usage statistics and shares nothing with advertisers. The window of the Windows app is drawn by Microsoft Edge WebView2, a part of Windows, to which the [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement) applies.

## Your choices

- **See or copy your data:** *Settings > Local database & backup > Export backup* (in the browser version *Settings > Your data & backup*). The API key is not part of a backup.
- **Stop using the AI assistant:** *Settings > AI assistant > Remove* deletes the key. Untick *Include my network* to send only your question. *New* clears the chat.
- **Delete everything:** *Settings > Reset > Delete all data* deletes your progress, projects, notes, settings, chat and API key.
- **Uninstall:** for the browser version, use *Delete all data* or clear the data of the site in your browser. Removing the Microsoft Store edition also deletes its data folder. For the GitHub edition, delete the folder `PacketShala-data` as well.
- For data that you sent to Google or Anthropic, use the controls of your account there.

## Children

PacketShala does not ask for personal information. It has no chat and no list of users; Multiuser connects only two people who send each other codes themselves. The AI services have their own age limits (see above).

## Changes and contact

If this policy changes, the new text appears on this page with a new date. Its [history](https://github.com/packetshala/packetshala.github.io/commits/main/PRIVACY.md) is public.

Questions: open an [issue on GitHub](https://github.com/packetshala/packetshala.github.io/issues). Please do not put personal information in it, because issues are public.
