"""Bank-specific login requirements from official public guides, checked 2026-12-12.
Documentation verification does not verify selectors, consent or a live bank connection.
"""
from copy import deepcopy
import re
from urllib.parse import urlsplit

CHECKED = "2026-12-12"

def field(key, label, kind="text"):
    return {"key":key,"label":label,"kind":kind,"required":kind not in ("password","bank_only"),"max_length":1024 if kind=="password" else 160}

USER = field("user_id","User ID")
PASSWORD = field("password","Login password","password")
OTP = field("verification","OTP / app approval (complete at the bank)","bank_only")
TOKEN = field("token","Token / PIN + token (enter only at the bank)","bank_only")

def portal(key,label,url,fields,source,notes,methods=None,kind="web",entry="login"):
    return {"id":key,"label":label,"login_url":url,"fields":fields,"sources":source if isinstance(source,list) else [source],
        "notes":notes,"methods":methods or [{"id":"password","label":"Bank ID / password"}],"kind":kind,
        "entry_kind":entry,"checked_on":CHECKED,"verification":"official_documentation","automatic_submission":False,
        "browser_profile_key":"ae_"+key.replace("-","_")}

def bank(code,name,aliases,website,portals):
    return {"code":code,"name":name,"aliases":aliases,"country":"AE","website":website,"portals":portals}

BANKS = [
 bank("adcb","Abu Dhabi Commercial Bank (ADCB)",["adcb","abu dhabi commercial bank"],"https://www.adcb.com/",[
  portal("adcb_personal","Personal Internet Banking","https://online.adcb.com/apps/ADCBIB/",[field("user_id","User ID / nickname"),PASSWORD,OTP],
   ["https://www.adcb.com/en/personal/","https://www.adcb.com/mib/faq.aspx"],"Personal login and mobile credentials differ from ProCash business access."),
  portal("adcb_procash","Business / Corporate - ProCash","https://www.adcb.com/procash/",[field("user_id","Username"),TOKEN],
   "https://www.adcb.com/waystobank/about-inet-banking/ProCash_Login_page_guide.html","Choose the bank's SMS OTP, mobile-token or device-token option. A generated token is not a reusable password.",methods=[{"id":"token","label":"Token / OTP at bank"}],entry="official_landing")]),
 bank("adib","Abu Dhabi Islamic Bank (ADIB)",["adib","abu dhabi islamic bank"],"https://www.adib.ae/",[
  portal("adib_personal","Personal - e-ADIB","https://simple.adib.ae/",[field("user_id","Username"),PASSWORD,OTP],"https://www.adib.ae/en/personal/services/internet-banking","Register and complete bank verification on the official e-ADIB screen."),
  portal("adib_direct","Business / Corporate - ADIB Direct","https://adibdirect.com/iportalweb/",[USER,PASSWORD,field("security_question","Security question / OTP (answer at bank)","bank_only")],
   "https://www.adib.ae/-/media/project/adib/adibsite/docs/corporate/infographics/current-eadib-users.pdf","ADIB Direct has separate business credentials. The public guide includes a security-question step; confirm current prompts on the bank page.")]),
 bank("al-hilal","Al Hilal Bank",["al hilal","al hilal bank"],"https://www.alhilalbank.ae/",[
  portal("al_hilal_app","Al Hilal mobile banking","https://www.alhilalbank.ae/en/ways-to-bank/mobile-banking",[],"https://www.alhilalbank.ae/en/ways-to-bank/mobile-banking","Current official access is app-led. No current desktop credential form was verified. Use the bank app and upload its official statement export.",methods=[{"id":"app","label":"Official mobile app"}],kind="mobile_app",entry="official_landing")]),
 bank("bob","Bank of Baroda (BOB)",["bank of baroda","bob","bank of baroda uae"],"https://www.bankofbarodauae.ae/",[
  portal("bob_uae","UAE - BarodaConnect (Retail / Corporate)","https://intl.bobibanking.com/intl/uae/uae.htm",[USER,field("password","Sign-on password","password"),OTP],
   "https://www.bankofbarodauae.ae/personal-banking/digital-banking","Select UAE and the Retail/Corporate option supplied by your bank. The UAE entry point is separate from India; any additional corporate fields must be confirmed on the bank screen.")]),
 bank("citibank","Citibank N.A.",["citibank","citi","citibank n.a."],"https://www.citibank.ae/",[
  portal("citi_personal","Citibank Online - UAE","https://online.citibank.ae/AEGCB/JSO/signon/flow.action",[USER,PASSWORD,OTP],
   "https://online.citibank.ae/AEGCB/JSO/signon/flow.action","Use your existing online User ID. Card details used for registration/recovery belong only on Citi's official site.")]),
 bank("cbd","Commercial Bank of Dubai (CBD)",["cbd","commercial bank of dubai"],"https://www.cbd.ae/",[
  portal("cbd_personal","Personal - CBD Online","https://cbdonline.cbd.ae/RIB_Portal_Web/Login",[USER,PASSWORD,field("secure_key","CBD Secure Key (generate in bank app)","bank_only")],
   ["https://www.cbd.ae/","https://www.cbd.ae/islami/personal/more/ways-of-banking/online-banking"],"CBD Secure Key may be required for each online login."),
  portal("cbd_business","Business / Corporate - iBusiness","https://ibusiness.cbd.ae/CIB_Login_Web/Login",[USER,TOKEN],
   ["https://www.cbd.ae/","https://www.cbd.ae/docs/librariesprovider2/default-document-library/how-to-get-account-and-transaction-details.pdf"],"The published token-user guide uses PIN + generated token. Complete the current authentication choice on the official portal.",methods=[{"id":"token","label":"PIN + token at bank"}])]),
 bank("dib","Dubai Islamic Bank (DIB)",["dib","dubai islamic bank"],"https://www.dib.ae/",[
  portal("dib_personal","Personal - alt online","https://online.dib.ae/",[USER,PASSWORD,OTP],
   ["https://www.dib.ae/alt/banking-on-the-go/online-banking","https://dib.ae/personal/home-finance/after-sale-services"],"Verify the bank's security image. Any UAE Pass or quick-login details are completed on the bank screen."),
  portal("dib_business","Business - alt business online","https://online.dib.ae/",[USER,PASSWORD,OTP],"https://dib.ae/alt/e-business/business-online","Use the business User ID provided for alt business online, not a personal banking identity.")]),
 bank("emirates-islamic","Emirates Islamic",["emirates islamic","emirates islamic bank"],"https://www.emiratesislamic.ae/",[
  portal("ei_personal","Personal - EI+","https://www.emiratesislamic.ae/en/ei-plus-interstitial-page",[USER,PASSWORD,OTP],
   ["https://www.emiratesislamic.ae/en/ways-to-bank/useful-videos","https://www.emiratesislamic.ae/en/ways-to-bank/online-banking"],"Follow the current EI+ login screen; SmartPass and device-trust approvals stay in the bank app.",entry="official_landing"),
  portal("ei_business","Business / Corporate - businessONLINE","https://businessonline.emiratesislamic.ae/",[field("subscriber_id","Subscriber ID"),USER,PASSWORD,OTP],
   "https://www.emiratesislamic.ae/-/media/ei/pdfs/business-online/demos-and-guides/ei_businessonline_download_statements.pdf","Enter Subscriber ID and User ID first; the bank then requests password and OTP in subsequent steps.")]),
 bank("enbd","Emirates NBD (ENBD)",["enbd","emirates nbd","emirates nbd bank"],"https://www.emiratesnbd.com/",[
  portal("enbd_personal","Personal - ENBD X Online","https://online.emiratesnbd.com/",[USER,PASSWORD,OTP],"https://www.emiratesnbd.com/en/ways-of-banking/online-banking","Use your existing ENBD X login. Complete SmartPass or app verification when requested."),
  portal("enbd_business","Business / Corporate - businessONLINE","https://businessonline.emiratesnbd.com/",[field("subscriber_id","Subscriber ID"),USER,PASSWORD,OTP],
   ["https://www.emiratesnbd.com/en/business-online","https://www.emiratesnbd.com/-/media/enbd/images/cib/businessonline-sections/downloadpdf/businessonline_how_to_access_your_statements.pdf"],"Subscriber ID and User ID are requested first. Authentication can use the bank's OTP or token method.")]),
 bank("hsbc","HSBC UAE",["hsbc","hsbc uae","hsbc bank"],"https://www.hsbc.ae/",[
  portal("hsbc_personal","Personal - HSBC UAE app approval","https://www.hsbc.ae/auth/",[field("bank_identity","Account/card details and HSBC UAE app approval (complete at HSBC)","bank_only")],
   "https://www.hsbc.ae/help/important-notices/","HSBC's 30 June 2026 notice replaces personal username/password/physical-key login with account/card details and HSBC UAE app approval. No reusable password field is offered here.",methods=[{"id":"app","label":"HSBC UAE app approval"}])]),
 bank("mashreq","Mashreq Bank",["mashreq","mashreq bank","mashreqbank"],"https://www.mashreq.com/",[
  portal("mashreq_personal","Personal - Mashreq Online","https://www.mashreq.com/login",[field("user_id","Username"),PASSWORD,OTP],"https://www.mashreq.com/uae/neo/digital-channels/online-banking","Use existing online banking credentials. Registration and recovery details belong only on the bank screen."),
  portal("mashreq_biz","Business / NEO BIZ - Mashreq Biz","https://sme-digital.mashreq.com/sme/onlinebanking/",[field("user_id","Login ID / User ID"),PASSWORD,OTP],
   "https://www.mashreq.com/en/uae/business/app-migration/welcome/","Business and NEO BIZ clients now use Mashreq Biz. Personal accounts must use the personal portal from the bank homepage; personal selectors have not been verified.")]),
 bank("rakbank","RAKBANK",["rakbank","rak bank","national bank of ras al khaimah"],"https://www.rakbank.ae/",[
  portal("rak_personal","Personal Digital Banking","https://retail.rakbankonline.ae/DigiRetailWeb/auth",[USER,PASSWORD,OTP],
   ["https://www.rakbank.ae/en/digital-banking/get-started/register-for-digital-banking","https://www.rakbank.ae/en/islamic/personal/digital-banking/stay-safe/security-tips"],"Use your digital banking User ID and password. Complete any bank verification on its screen."),
  portal("rak_business","Business Digital Banking","https://www.rakbank.ae/en/islamic/business/digital-banking/ways-to-bank/rakbank-business",[USER,PASSWORD,field("raktoken","RAKToken code / approval (complete in bank app)","bank_only")],
   "https://www.rakbank.ae/en/business/digital-banking/ways-to-bank/rakbank-business-app","Business web login uses User ID, password and a RAKToken code. Open the official bank page and select Business login.",entry="official_landing"),
  portal("rak_corporate","Corporate Digital Banking","https://www.rakbank.ae/en/islamic/business/digital-banking/ways-to-bank/rakbank-business",[field("corporate_id","Corporate ID"),USER,PASSWORD,TOKEN],
   "https://www.rakbank.ae/en/islamic/business/digital-banking/ways-to-bank/rakbank-business","Corporate login uses Corporate ID and corporate User ID. RAKToken PIN belongs only in the bank app.",entry="official_landing")]),
 bank("standard-chartered","Standard Chartered",["standard chartered","standard chartered bank","scb"],"https://www.sc.com/ae/",[
  portal("sc_personal","Personal Online Banking","https://www.sc.com/ae/online-banking-login/",[field("user_id","Username"),PASSWORD,field("mobile_key","SC Mobile Key approval (complete in bank app)","bank_only")],
   ["https://www.sc.com/ae/digital-banking/","https://www.sc.com/ae/digital-banking/sc-mobile-key/"],"SC Mobile Key approval is required for each online login; saving a password does not remove that step.",entry="official_landing"),
  portal("sc_business","Business / Corporate - Straight2Bank","https://s2b.standardchartered.com/",[field("group_id","Group ID"),USER,PASSWORD,TOKEN],
   ["https://www.sc.com/ae/digital-banking/","https://www.sc.com/en/uploads/sites/66/content/docs/Straight2Bank-Mobile-App-Registration-FAQ.pdf"],"Use Group ID and User ID. Authentication depends on your Straight2Bank entitlement; complete token/app prompts on the bank screen.")]),
 bank("wio","Wio Bank PJSC",["wio","wio bank","wio bank pjsc"],"https://wio.io/",[
  portal("wio_personal","Wio Personal mobile app","https://wio.io/",[],"https://wio.io/","Use Wio Personal in its official mobile app. The Business web guide is not a Personal web-login specification.",methods=[{"id":"app","label":"Official Wio Personal app"}],kind="mobile_app",entry="official_landing"),
  portal("wio_business","Wio Business Web","https://business.wio.io/",[field("email","Registered email","email"),field("password","Password / passcode","password"),OTP],
   "https://desk.wio.io/support/solutions/articles/501000414622-wio-business-web-and-app-guide","Password mode needs email, password/passcode and a one-time code. QR mode requires Wio Business app v98+ and approval in the app; web access is intended for desktop.",methods=[{"id":"password","label":"Email + password / passcode"},{"id":"qr","label":"QR + Wio Business app approval"}])])
]


def normalize(name):
    return re.sub(r"[^a-z0-9]", "", name.casefold())


def match_bank(country, name="", external_id=None):
    if country != "AE":
        return None
    for b in BANKS:
        if external_id == "directory:AE:"+b["code"] or normalize(name) in {normalize(n) for n in [b["name"],*b["aliases"]]}:
            return deepcopy(b)
    return None


def find_portal(bank_info, portal_id):
    return next((p for p in bank_info["portals"] if p["id"]==portal_id),None)


def browser_profiles():
    from app.integrations.banks.profiles import BrowserProfile
    items=[]
    for b in BANKS:
        for p in b["portals"]:
            if p["kind"] != "web":
                continue
            items.append(BrowserProfile(key=p["browser_profile_key"],name=b["name"]+" - "+p["label"],country="AE",
                aliases=[b["name"],*b["aliases"]],website=b["website"],login_url=p["login_url"],
                domains=list(dict.fromkeys([urlsplit(b["website"]).hostname,urlsplit(p["login_url"]).hostname])),
                official_reference=p["sources"][0],limitations=[p["notes"],"Official documentation checked; automatic form submission and statement retrieval require a reviewed adapter."]))
    return items
