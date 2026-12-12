export interface BankLoginField {key:string;label:string;kind:'text'|'email'|'password'|'bank_only';required:boolean;max_length:number}
export interface BankLoginPortal {id:string;label:string;login_url:string;fields:BankLoginField[];sources:string[];notes:string;methods:{id:string;label:string}[];kind:'web'|'mobile_app';entry_kind:string;checked_on:string;verification:string;automatic_submission:boolean;browser_profile_key:string}
export interface BankLoginBank {code:string;name:string;country:string;aliases:string[];website:string;portals:BankLoginPortal[]}
export interface BankLoginDraft {portal_id:string;method:string;fields:Record<string,string>;save_password:boolean}
export interface BankLoginStatus {bank:BankLoginBank|null;portal_id:string|null;method:string|null;saved_fields:string[];saved_at:string|null;automatic_submission:boolean}
export const loginDraft=(bank:BankLoginBank):BankLoginDraft=>({portal_id:bank.portals[0].id,method:bank.portals[0].methods[0].id,fields:{},save_password:false});
export const matchLoginBank=(banks:BankLoginBank[]|undefined,name:string,externalId?:string)=>{const normalize=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'');return banks?.find(b=>externalId===`directory:AE:${b.code}`||[b.name,...b.aliases].some(n=>normalize(n)===normalize(name)));};
