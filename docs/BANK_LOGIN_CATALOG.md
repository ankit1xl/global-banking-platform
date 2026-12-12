# Bank-specific login catalogue

Checked against official public sources on 12 December 2026. These are documented requirements, not proof of authenticated browser automation. Public pages do not establish permission to automate, working DOM selectors, consent or successful statement retrieval.

The 14 UAE directory banks have 25 portal specifications. The UI renders their own field labels, login choices and source links when adding an account and when viewing an existing account. Personal and Business/Corporate access are selected explicitly; savings/current account type alone does not identify a portal.

## Behaviour

The server owns portal URLs and field allowlists. Account setup stores only allowed reusable values, encrypted with AES-GCM and tenant plus account context. Password storage requires explicit consent. GET responses return saved field names, never login values or ciphertext. OTP, PIN-plus-token, Secure Key, Mobile Key and app approval are bank-only steps and cannot be posted as stored fields. Switching portal/method drops prior credentials. Changing a login identity removes its prior password. Forget removes setup and any legacy saved login. Job payloads never contain the saved values.

Opening a saved web portal queues the existing visible, guarded browser in login-only mode. No selector is invented from documentation. The bundled catalogue profiles have automatic submission and statement retrieval disabled. A reviewed adapter can load only the selected account and portal values at worker execution, with explicit selectors for additional subscriber/corporate/group identities. Changing a profile scope requires the login setup to be saved again; selectors are never guessed from a public guide. Statement retrieval separately requires a reviewed permitted workflow. App-only entries cannot start a browser job and do not fall back to that bank's Business portal. Existing HDFC flows remain separate.

## Official source register

### Abu Dhabi Commercial Bank (ADCB)

- **Personal Internet Banking**: User ID / nickname, Login password, OTP / app approval (complete at the bank). Personal login and mobile credentials differ from ProCash business access.
  Entry: https://online.adcb.com/apps/ADCBIB/
  Official source: https://www.adcb.com/en/personal/
  Official source: https://www.adcb.com/mib/faq.aspx
- **Business / Corporate - ProCash**: Username, Token / PIN + token (enter only at the bank). Choose the bank's SMS OTP, mobile-token or device-token option. A generated token is not a reusable password.
  Entry: https://www.adcb.com/procash/
  Official source: https://www.adcb.com/waystobank/about-inet-banking/ProCash_Login_page_guide.html

### Abu Dhabi Islamic Bank (ADIB)

- **Personal - e-ADIB**: Username, Login password, OTP / app approval (complete at the bank). Register and complete bank verification on the official e-ADIB screen.
  Entry: https://simple.adib.ae/
  Official source: https://www.adib.ae/en/personal/services/internet-banking
- **Business / Corporate - ADIB Direct**: User ID, Login password, Security question / OTP (answer at bank). ADIB Direct has separate business credentials. The public guide includes a security-question step; confirm current prompts on the bank page.
  Entry: https://adibdirect.com/iportalweb/
  Official source: https://www.adib.ae/-/media/project/adib/adibsite/docs/corporate/infographics/current-eadib-users.pdf

### Al Hilal Bank

- **Al Hilal mobile banking**: . Current official access is app-led. No current desktop credential form was verified. Use the bank app and upload its official statement export.
  Entry: https://www.alhilalbank.ae/en/ways-to-bank/mobile-banking
  Official source: https://www.alhilalbank.ae/en/ways-to-bank/mobile-banking

### Bank of Baroda (BOB)

- **UAE - BarodaConnect (Retail / Corporate)**: User ID, Sign-on password, OTP / app approval (complete at the bank). Select UAE and the Retail/Corporate option supplied by your bank. The UAE entry point is separate from India; any additional corporate fields must be confirmed on the bank screen.
  Entry: https://intl.bobibanking.com/intl/uae/uae.htm
  Official source: https://www.bankofbarodauae.ae/personal-banking/digital-banking

### Citibank N.A.

- **Citibank Online - UAE**: User ID, Login password, OTP / app approval (complete at the bank). Use your existing online User ID. Card details used for registration/recovery belong only on Citi's official site.
  Entry: https://online.citibank.ae/AEGCB/JSO/signon/flow.action
  Official source: https://online.citibank.ae/AEGCB/JSO/signon/flow.action

### Commercial Bank of Dubai (CBD)

- **Personal - CBD Online**: User ID, Login password, CBD Secure Key (generate in bank app). CBD Secure Key may be required for each online login.
  Entry: https://cbdonline.cbd.ae/RIB_Portal_Web/Login
  Official source: https://www.cbd.ae/
  Official source: https://www.cbd.ae/islami/personal/more/ways-of-banking/online-banking
- **Business / Corporate - iBusiness**: User ID, Token / PIN + token (enter only at the bank). The published token-user guide uses PIN + generated token. Complete the current authentication choice on the official portal.
  Entry: https://ibusiness.cbd.ae/CIB_Login_Web/Login
  Official source: https://www.cbd.ae/
  Official source: https://www.cbd.ae/docs/librariesprovider2/default-document-library/how-to-get-account-and-transaction-details.pdf

### Dubai Islamic Bank (DIB)

- **Personal - alt online**: User ID, Login password, OTP / app approval (complete at the bank). Verify the bank's security image. Any UAE Pass or quick-login details are completed on the bank screen.
  Entry: https://online.dib.ae/
  Official source: https://www.dib.ae/alt/banking-on-the-go/online-banking
  Official source: https://dib.ae/personal/home-finance/after-sale-services
- **Business - alt business online**: User ID, Login password, OTP / app approval (complete at the bank). Use the business User ID provided for alt business online, not a personal banking identity.
  Entry: https://online.dib.ae/
  Official source: https://dib.ae/alt/e-business/business-online

### Emirates Islamic

- **Personal - EI+**: User ID, Login password, OTP / app approval (complete at the bank). Follow the current EI+ login screen; SmartPass and device-trust approvals stay in the bank app.
  Entry: https://www.emiratesislamic.ae/en/ei-plus-interstitial-page
  Official source: https://www.emiratesislamic.ae/en/ways-to-bank/useful-videos
  Official source: https://www.emiratesislamic.ae/en/ways-to-bank/online-banking
- **Business / Corporate - businessONLINE**: Subscriber ID, User ID, Login password, OTP / app approval (complete at the bank). Enter Subscriber ID and User ID first; the bank then requests password and OTP in subsequent steps.
  Entry: https://businessonline.emiratesislamic.ae/
  Official source: https://www.emiratesislamic.ae/-/media/ei/pdfs/business-online/demos-and-guides/ei_businessonline_download_statements.pdf

### Emirates NBD (ENBD)

- **Personal - ENBD X Online**: User ID, Login password, OTP / app approval (complete at the bank). Use your existing ENBD X login. Complete SmartPass or app verification when requested.
  Entry: https://online.emiratesnbd.com/
  Official source: https://www.emiratesnbd.com/en/ways-of-banking/online-banking
- **Business / Corporate - businessONLINE**: Subscriber ID, User ID, Login password, OTP / app approval (complete at the bank). Subscriber ID and User ID are requested first. Authentication can use the bank's OTP or token method.
  Entry: https://businessonline.emiratesnbd.com/
  Official source: https://www.emiratesnbd.com/en/business-online
  Official source: https://www.emiratesnbd.com/-/media/enbd/images/cib/businessonline-sections/downloadpdf/businessonline_how_to_access_your_statements.pdf

### HSBC UAE

- **Personal - HSBC UAE app approval**: Account/card details and HSBC UAE app approval (complete at HSBC). HSBC's 30 June 2026 notice replaces personal username/password/physical-key login with account/card details and HSBC UAE app approval. No reusable password field is offered here.
  Entry: https://www.hsbc.ae/auth/
  Official source: https://www.hsbc.ae/help/important-notices/

### Mashreq Bank

- **Personal - Mashreq Online**: Username, Login password, OTP / app approval (complete at the bank). Use existing online banking credentials. Registration and recovery details belong only on the bank screen.
  Entry: https://www.mashreq.com/login
  Official source: https://www.mashreq.com/uae/neo/digital-channels/online-banking
- **Business / NEO BIZ - Mashreq Biz**: Login ID / User ID, Login password, OTP / app approval (complete at the bank). Business and NEO BIZ clients now use Mashreq Biz. Personal accounts must use the personal portal from the bank homepage; personal selectors have not been verified.
  Entry: https://sme-digital.mashreq.com/sme/onlinebanking/
  Official source: https://www.mashreq.com/en/uae/business/app-migration/welcome/

### RAKBANK

- **Personal Digital Banking**: User ID, Login password, OTP / app approval (complete at the bank). Use your digital banking User ID and password. Complete any bank verification on its screen.
  Entry: https://retail.rakbankonline.ae/DigiRetailWeb/auth
  Official source: https://www.rakbank.ae/en/digital-banking/get-started/register-for-digital-banking
  Official source: https://www.rakbank.ae/en/islamic/personal/digital-banking/stay-safe/security-tips
- **Business Digital Banking**: User ID, Login password, RAKToken code / approval (complete in bank app). Business web login uses User ID, password and a RAKToken code. Open the official bank page and select Business login.
  Entry: https://www.rakbank.ae/en/islamic/business/digital-banking/ways-to-bank/rakbank-business
  Official source: https://www.rakbank.ae/en/business/digital-banking/ways-to-bank/rakbank-business-app
- **Corporate Digital Banking**: Corporate ID, User ID, Login password, Token / PIN + token (enter only at the bank). Corporate login uses Corporate ID and corporate User ID. RAKToken PIN belongs only in the bank app.
  Entry: https://www.rakbank.ae/en/islamic/business/digital-banking/ways-to-bank/rakbank-business
  Official source: https://www.rakbank.ae/en/islamic/business/digital-banking/ways-to-bank/rakbank-business

### Standard Chartered

- **Personal Online Banking**: Username, Login password, SC Mobile Key approval (complete in bank app). SC Mobile Key approval is required for each online login; saving a password does not remove that step.
  Entry: https://www.sc.com/ae/online-banking-login/
  Official source: https://www.sc.com/ae/digital-banking/
  Official source: https://www.sc.com/ae/digital-banking/sc-mobile-key/
- **Business / Corporate - Straight2Bank**: Group ID, User ID, Login password, Token / PIN + token (enter only at the bank). Use Group ID and User ID. Authentication depends on your Straight2Bank entitlement; complete token/app prompts on the bank screen.
  Entry: https://s2b.standardchartered.com/
  Official source: https://www.sc.com/ae/digital-banking/
  Official source: https://www.sc.com/en/uploads/sites/66/content/docs/Straight2Bank-Mobile-App-Registration-FAQ.pdf

### Wio Bank PJSC

- **Wio Personal mobile app**: . Use Wio Personal in its official mobile app. The Business web guide is not a Personal web-login specification.
  Entry: https://wio.io/
  Official source: https://wio.io/
- **Wio Business Web**: Registered email, Password / passcode, OTP / app approval (complete at the bank). Password mode needs email, password/passcode and a one-time code. QR mode requires Wio Business app v98+ and approval in the app; web access is intended for desktop.
  Entry: https://business.wio.io/
  Official source: https://desk.wio.io/support/solutions/articles/501000414622-wio-business-web-and-app-guide

## Validation

Focused API tests cover catalogue coverage, password consent, encrypted storage, account-bound decryption, identity changes, transient-code rejection, portal selection and app-only handling. UI tests cover bank-dependent fields, switching accounts and portal/method changes without carrying unsaved credentials. No real bank credentials were used or submitted.
