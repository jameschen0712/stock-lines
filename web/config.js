// 網站設定：名稱與 Supabase 公開連線資訊（anon key 本來就是公開的，可以放這裡）
window.APP = {
  name: '股脈',
  telegramBot: 'gumai_james_bot',      // Telegram 機器人帳號（不含 @），建立後填入
  supabaseUrl: 'https://diifvlgkysbikxqkvnxc.supabase.co',      // 例如 https://abcdxyz.supabase.co
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpaWZ2bGdreXNiaWt4cWt2bnhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5MzM1MDgsImV4cCI6MjExMjUwOTUwOH0.KsaLJ_o-V3_yTHaq8giS9QEE_Mnp2UNjjhWqoeTN5U0'   // anon public key（eyJ... 開頭）。絕對不要放 service_role key
};
