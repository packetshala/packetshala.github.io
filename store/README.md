# Microsoft Store edition

The same PacketShala as an MSIX package. The Store signs it, so Windows shows no "Windows protected your PC" warning, and the Store installs updates.

| File | What it is |
|---|---|
| `identity.json` | the app's identity from Partner Center |
| `AppxManifest.xml` | description of the package for Windows (template) |
| `Assets/` | icons for the Start menu, taskbar and Store in all sizes |
| `priconfig.xml` | settings of `makepri` (picks the right icon size) |
| `make_layout.py` | fills in the manifest; used by the workflow |
| `test_package.ps1` | installs the package on Windows, tests it and removes it |
| `sign_for_test.ps1` | signs a copy with a certificate made for the test, so that Windows installs it |
| `listing/listing.json` | texts for the Store page and for Microsoft's testers |

## What is different from the GitHub edition

- Data is in `%LOCALAPPDATA%\Packages\<package>\LocalState` and is deleted when the app is uninstalled. The program folder is read-only.
- The app does not update itself (`PACKETSHALA_STORE=1`, set by `backend/packetshala_launcher.py`). Every update route answers 400.
- It uses port 8321, so both editions can run at the same time.

## Once: the identity

1. Open a free individual developer account at <https://storedeveloper.microsoft.com>.
2. In [Partner Center](https://aka.ms/submitwindowsapp): *New product > MSIX or PWA app*, reserve the name **PacketShala** (a reservation lasts three months).
3. *Product management > Product identity*: copy the three values into `identity.json` and set `from_partner_center` to `true`. They are not secret.

| Partner Center | `identity.json` |
|---|---|
| Package/Identity/Name | `name` |
| Package/Identity/Publisher | `publisher` |
| Package/Properties/PublisherDisplayName | `publisher_display_name` |

## Answers in Partner Center

The texts are in `listing/listing.json`. Keep these answers in every submission:

- *Properties*: the app transmits personal information: **Yes** (questions to the AI assistant), with the link to `PRIVACY.md`.
- *Properties*: "incorporates generative AI features": **ticked**. The Store requires it.
- *Properties*: "automatic backups to OneDrive": **not ticked**. The privacy policy says that data stays on the computer, and the data folder can hold an API key.
- *Submission options*: the reason for `runFullTrust` and the notes for certification.

## Every version

1. Raise the version everywhere (see the main README) and push.
2. *Actions > Build the Microsoft Store package > Run workflow*. It builds the package, installs it on a Windows computer of GitHub, tests it, and runs Microsoft's certification kit on it.
3. Open the finished run and download **PacketShala-Store-package** under *Artifacts*. Unzip it.
4. Partner Center: new submission, *Packages*: upload the `.msix` file. *Store listings > What's new in this version*: write what changed. Submit.

A file with `TEST-do-not-upload` in its name was made before the identity was filled in. The Store does not accept it.
