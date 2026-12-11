// 網站設定：名稱與 Supabase 公開連線資訊（anon key 本來就是公開的，可以放這裡）
window.APP = {
  name: '股脈',
  supabaseUrl: '',      // 例如 https://abcdxyz.supabase.co
  supabaseAnonKey: ''   // anon public key（eyJ... 開頭）。絕對不要放 service_role key
};
