# Reply to App Review — Guideline 1.2 (paste into App Store Connect)

Hello App Review team,

Thank you for the review. Below are our answers, the requested document (attached PDF) and the demo video link.

**1. Filtering methods**
- **Text prompts:** The app has no text prompt field and no free-form generation. Users cannot type instructions to create images.
- **Uploaded photos:** Photos are used on the device only to locate the face and hair area (MediaPipe). A photo with no detectable face is rejected with an on-screen message before any processing. Photos are never uploaded or stored on our servers.
- **Generated results:** The only output is a fixed 3D head ellipse with rendered hair, drawn from preset numeric parameters (length, curl, volume, color), plus one of two fixed body models. The user's photo is never edited, re-drawn or shown as a generated image, so sexualized or intimate edits of a real person are not technically possible.
- **Remote content (salon styles, uploaded by verified salon owners):** Keyword filtering runs at upload (server, before publication) and again when content is listed (server and client). Users can report any salon style; one sexual-content report, or reports from 3 different users, hides the item automatically until a moderator reviews it.

**2. Preventing sexual or objectionable content of real people**
There is no image generation from photos. Faces are not reproduced; the output is a generic head ellipse with synthetic hair. There is no face swap, body editing, undressing, or photo-based editing feature. The optional AI agent feature asks for consent each time and sends only one image of the 3D preview (never the original photo); it is not stored on our servers and its result is shown only to the requesting user.

**3. Consistency, review and bypass attempts**
The same blocklist (`ugc-filter`) is used for all built-in styles, all remotely delivered salon styles and the clothing catalog. Text is normalized (Unicode NFKC, lower-case, number/symbol substitutions, spaces and punctuation removed) before matching, to catch spelling tricks. The list is reviewed monthly and updated immediately when a report reveals a new term. Built-in templates are fixed in the app binary and cannot be changed remotely.

**4. Actions on violations**
- Reported content is reviewed within 24 hours in our moderation console.
- Actions: dismiss, remove content, remove + warning to the salon (3 warnings = automatic suspension), remove + suspension (all of the salon's styles are unpublished and uploads are blocked).
- Users can block a salon from the "⋯" menu on any style card; its styles disappear immediately.
- Salon owners accept our Terms of Service at sign-up, which state there is no tolerance for objectionable content or abusive users.
- Contact: choisunfriend@gmail.com

**5. Promotion outside the App Store**
[링크 넣기 — 없으면: "The app is not promoted outside the App Store at this time."]
Features, services and pricing described there match the app. We also updated our store description to state accurately which features require sign-in and what data leaves the device.

**Demo video:** [공개 링크 넣기]

Best regards,
