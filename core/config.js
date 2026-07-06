'use strict';

// =============================================================================
// core/config.js
// -----------------------------------------------------------------------------
// Sorumluluk: Jarvis ayarlarını (settings.json) diskten okumak, bellekte
// cache'lemek, dot-notation ile okuma/yazma yapmak ve değişiklikleri otomatik
// olarak diske kaydetmek.
//
// - Node.js 22+ ile uyumludur (fs, path gibi yalnızca yerleşik modülleri kullanır).
// - Harici hiçbir npm paketi kullanılmaz.
// - Factory pattern: createConfigStore() her çağrıldığında bağımsız, kendi
//   dosya yolu ve bellek cache'ine sahip yeni bir config store üretir. Bu sayede
//   ihtiyaç halinde birden fazla store oluşturulabilir (ör. test ortamlarında
//   geçici bir klasörle izole store kurmak için).
// - Dosyanın en altında, uygulamanın geneli tarafından doğrudan kullanılabilecek
//   hazır bir "varsayılan singleton" örneği de export edilir.
// =============================================================================

const fs = require('fs');
const path = require('path');

// -----------------------------------------------------------------------------
// Varsayılan ayarlar
// -----------------------------------------------------------------------------
// settings.json dosyası hiç yoksa ya da bozuksa (parse edilemiyorsa) bu obje
// hem bellek cache'i hem de disk içeriği olarak kullanılır.
const DEFAULT_SETTINGS = {
logging: {
enabled: true,
level: 'info',
},
ai: {
enabled: true,
},
memory: {
enabled: true,
},
};

// -----------------------------------------------------------------------------
// Yardımcı fonksiyon: derin kopya (deep clone)
// -----------------------------------------------------------------------------
// DEFAULT_SETTINGS objesini doğrudan referans olarak kullanmamak için her
// ihtiyaç duyulduğunda temiz bir kopyası üretilir. Böylece bir store'daki
// değişiklik başka bir store'u ya da DEFAULT_SETTINGS sabitini etkilemez.
function deepClone(value) {
return JSON.parse(JSON.stringify(value));
}

// -----------------------------------------------------------------------------
// Yardımcı fonksiyon: değerin "düz obje" olup olmadığını kontrol eder
// -----------------------------------------------------------------------------
// Dot-notation ile iç içe alanlara inerken, dizi (array) veya null gibi
// değerlerin yanlışlıkla obje gibi işlenmesini engellemek için kullanılır.
function isPlainObject(value) {
return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// =============================================================================
// FACTORY: createConfigStore
// -----------------------------------------------------------------------------
// Bağımsız bir config store örneği oluşturur ve dışa açık API'sini
// (getSetting, setSetting, hasSetting, removeSetting, getAllSettings,
// resetSettings, save, reload) içeren bir obje döndürür.
//
// @param {object} [options]
// @param {string} [options.configDir] Ayar dosyasının bulunacağı klasör.
//   Belirtilmezse proje kökündeki "config" klasörü kullanılır.
// @param {string} [options.fileName] Ayar dosyasının adı (varsayılan: settings.json).
// @returns {object} Config store API'si.
// =============================================================================
function createConfigStore(options = {}) {
// Ayar dosyasının klasörü: varsayılan olarak core/ klasörünün bir üstündeki
// "config" klasörüdür (yani proje_kökü/config/settings.json).
const configDir = options.configDir || path.join(__dirname, '..', 'config');
const fileName = options.fileName || 'settings.json';
const CONFIG_FILE = path.join(configDir, fileName);

// Bellekteki ayar cache'i. İlk kullanımda otomatik olarak diskten
// yüklenir (bkz. ensureLoaded / getAllSettings).
let settingsCache = null;

// ---------------------------------------------------------------------------
// ensureConfigDir
// ---------------------------------------------------------------------------
// Ayar dosyasının yazılacağı klasör diskte yoksa oluşturur. recursive: true
// sayesinde iç içe klasörler de tek seferde oluşturulabilir.
function ensureConfigDir() {
if (!fs.existsSync(configDir)) {
fs.mkdirSync(configDir, { recursive: true });
}
}

// ---------------------------------------------------------------------------
// writeToDisk
// ---------------------------------------------------------------------------
// Verilen ayar objesini biçimlendirilmiş (okunabilir) JSON olarak
// settings.json dosyasına senkron şekilde yazar.
function writeToDisk(data) {
ensureConfigDir();
fs.writeFileSync(CONFIG_FILE, JSON.stringify(data, null, 2), 'utf8');
}

// ---------------------------------------------------------------------------
// createDefaultFile
// ---------------------------------------------------------------------------
// Varsayılan ayarlarla settings.json dosyasını (yeniden) oluşturur ve bu
// varsayılan ayarların bir kopyasını döndürür. Hem "dosya hiç yok" hem de
// "dosya bozuk" durumlarında kullanılır.
function createDefaultFile() {
const defaults = deepClone(DEFAULT_SETTINGS);
writeToDisk(defaults);
return defaults;
}

// ---------------------------------------------------------------------------
// reload
// ---------------------------------------------------------------------------
// Ayarları doğrudan diskten okuyup bellek cache'ini günceller ve günceli
// döndürür. Dosya yoksa varsayılan ayarlarla oluşturulur. Dosya içeriği
// geçersiz JSON ise (bozuksa) sessizce varsayılan ayarlara dönülür ve
// dosya da bu varsayılan içerikle onarılır.
//
// @returns {object} Güncel (yüklenmiş) ayarlar.
function reload() {
try {
ensureConfigDir();

// Dosya hiç yoksa: varsayılan ayarlarla oluştur ve onu kullan.  
  if (!fs.existsSync(CONFIG_FILE)) {  
    settingsCache = createDefaultFile();  
    return settingsCache;  
  }  

  const rawContent = fs.readFileSync(CONFIG_FILE, 'utf8');  

  // Dosya var ama boşsa da bozuk kabul edilir, varsayılana dönülür.  
  if (!rawContent.trim()) {  
    settingsCache = createDefaultFile();  
    return settingsCache;  
  }  

  // JSON.parse başarısız olursa (bozuk/eksik JSON) catch bloğuna düşer.  
  settingsCache = JSON.parse(rawContent);  
  return settingsCache;  
} catch (error) {  
  // JSON bozuksa (parse hatası) ya da başka bir okuma hatası oluşursa  
  // varsayılan ayarlara dön ve dosyayı da bu haliyle onar.  
  console.error(  
    `Ayarlar okunurken hata oluştu, varsayılan ayarlara dönülüyor: ${error.message}`  
  );  
  settingsCache = createDefaultFile();  
  return settingsCache;  
}

}

// ---------------------------------------------------------------------------
// ensureLoaded
// ---------------------------------------------------------------------------
// Bellek cache'i henüz doldurulmamışsa (uygulama ilk defa bir ayara erişiyorsa)
// diskten otomatik yükleme yapar. Zaten yüklenmişse cache'i olduğu gibi döndürür.
function ensureLoaded() {
if (settingsCache === null) {
return reload();
}
return settingsCache;
}

// ---------------------------------------------------------------------------
// save
// ---------------------------------------------------------------------------
// Bellekteki mevcut ayar cache'ini olduğu gibi diske yazar. Cache henüz
// hiç yüklenmemişse önce otomatik olarak yüklenir (böylece boş bir dosya
// yazılması engellenir).
//
// @returns {object} Diske yazılan ayarlar.
function save() {
const current = ensureLoaded();
writeToDisk(current);
return current;
}

// ---------------------------------------------------------------------------
// getAllSettings
// ---------------------------------------------------------------------------
// Bellekteki tüm ayarları döndürür. Gerekirse önce diskten yükler.
//
// @returns {object} Güncel ayarlar objesi (referans, kopya değil).
function getAllSettings() {
return ensureLoaded();
}

// ---------------------------------------------------------------------------
// resetSettings
// ---------------------------------------------------------------------------
// Ayarları varsayılan değerlere sıfırlar, bunu hem bellekte hem diskte
// kalıcı hale getirir.
//
// @returns {object} Varsayılan ayarlar.
function resetSettings() {
settingsCache = deepClone(DEFAULT_SETTINGS);
writeToDisk(settingsCache);
return settingsCache;
}

// ---------------------------------------------------------------------------
// getSetting
// ---------------------------------------------------------------------------
// Dot-notation (nokta ile ayrılmış) bir yol kullanarak tek bir ayar
// değerini okur. Örnek: getSetting('ai.enabled')
//
// @param {string} keyPath Örn: 'logging.level'
// @param {} [defaultValue] Yol bulunamazsa döndürülecek değer.
// @returns {} Bulunan değer ya da defaultValue.
function getSetting(keyPath, defaultValue) {
if (!keyPath || typeof keyPath !== 'string') {
throw new Error('Geçersiz ayar anahtarı (keyPath bir string olmalı).');
}

const settings = ensureLoaded();  
const keys = keyPath.split('.');  
let current = settings;  

for (const key of keys) {  
  if (!isPlainObject(current) || !(key in current)) {  
    return defaultValue;  
  }  
  current = current[key];  
}  

return current;

}

// ---------------------------------------------------------------------------
// hasSetting
// ---------------------------------------------------------------------------
// Belirtilen dot-notation yolunun ayarlarda gerçekten tanımlı olup
// olmadığını kontrol eder (değeri undefined olsa bile anahtar varsa true
// döner; anahtarın kendisi hiç yoksa false döner).
//
// @param {string} keyPath
// @returns {boolean}
function hasSetting(keyPath) {
if (!keyPath || typeof keyPath !== 'string') {
throw new Error('Geçersiz ayar anahtarı (keyPath bir string olmalı).');
}

const settings = ensureLoaded();  
const keys = keyPath.split('.');  
let current = settings;  

for (const key of keys) {  
  if (!isPlainObject(current) || !(key in current)) {  
    return false;  
  }  
  current = current[key];  
}  

return true;

}

// ---------------------------------------------------------------------------
// setSetting
// ---------------------------------------------------------------------------
// Dot-notation bir yol kullanarak tek bir ayar değerini günceller (yol
// üzerindeki ara nesneler yoksa otomatik olarak oluşturulur) ve değişikliği
// hemen diske kaydeder (otomatik save()).
//
// Örnek: setSetting('ai.enabled', false)
//
// @param {string} keyPath
// @param {*} value
// @returns {object} Güncellenmiş tüm ayarlar.
function setSetting(keyPath, value) {
if (!keyPath || typeof keyPath !== 'string') {
throw new Error('Geçersiz ayar anahtarı (keyPath bir string olmalı).');
}

const settings = ensureLoaded();  
const keys = keyPath.split('.');  
let target = settings;  

// Son anahtara kadar olan tüm ara seviyelere iner; yol üzerinde obje  
// olmayan ya da eksik bir seviye varsa onu boş bir objeyle oluşturur.  
for (let i = 0; i < keys.length - 1; i++) {  
  const key = keys[i];  
  if (!isPlainObject(target[key])) {  
    target[key] = {};  
  }  
  target = target[key];  
}  

const lastKey = keys[keys.length - 1];  
target[lastKey] = value;  

// setSetting() çağrıldığında değişiklik otomatik olarak diske yazılır.  
save();  

return settings;

}

// ---------------------------------------------------------------------------
// removeSetting
// ---------------------------------------------------------------------------
// Dot-notation bir yol kullanarak tek bir ayarı tamamen siler (anahtarıyla
// birlikte kaldırır) ve değişikliği diske kaydeder. Yol bulunamazsa
// hiçbir şey yapmaz ve false döner.
//
// Örnek: removeSetting('ai.enabled')
//
// @param {string} keyPath
// @returns {boolean} Silme işlemi gerçekleştiyse true, yol bulunamadıysa false.
function removeSetting(keyPath) {
if (!keyPath || typeof keyPath !== 'string') {
throw new Error('Geçersiz ayar anahtarı (keyPath bir string olmalı).');
}

const settings = ensureLoaded();  
const keys = keyPath.split('.');  
let target = settings;  

// Son anahtara kadar iner; yol üzerinde eksik bir seviye varsa  
// silinecek bir şey yok demektir.  
for (let i = 0; i < keys.length - 1; i++) {  
  const key = keys[i];  
  if (!isPlainObject(target[key])) {  
    return false;  
  }  
  target = target[key];  
}  

const lastKey = keys[keys.length - 1];  
if (!isPlainObject(target) || !(lastKey in target)) {  
  return false;  
}  

delete target[lastKey];  

// Silme işlemi de bir değişikliktir, otomatik olarak diske kaydedilir.  
save();  

return true;

}

// ---------------------------------------------------------------------------
// Store API'sinin dışa açılan yüzeyi.
// ---------------------------------------------------------------------------
return {
getSetting,
setSetting,
hasSetting,
removeSetting,
getAllSettings,
resetSettings,
save,
reload,
// Test/debug amaçlı: bu store'un ayar dosyasının tam yolu.
CONFIG_FILE,
};
}

// =============================================================================
// Varsayılan singleton
// -----------------------------------------------------------------------------
// Uygulamanın geneli, her seferinde kendi store'unu oluşturmak yerine
// doğrudan bu hazır örneği kullanabilir:
//
//   const config = require('./core/config');
//   config.getSetting('ai.enabled');
//   config.setSetting('logging.level', 'debug');
//
// İhtiyaç halinde (ör. testlerde izole bir ayar dosyasıyla çalışmak için)
// createConfigStore() factory fonksiyonu da ayrıca export edilir.
// =============================================================================
const defaultConfigStore = createConfigStore();

module.exports = {
getSetting: defaultConfigStore.getSetting,
setSetting: defaultConfigStore.setSetting,
hasSetting: defaultConfigStore.hasSetting,
removeSetting: defaultConfigStore.removeSetting,
getAllSettings: defaultConfigStore.getAllSettings,
resetSettings: defaultConfigStore.resetSettings,
save: defaultConfigStore.save,
reload: defaultConfigStore.reload,

// İleri düzey kullanım: bağımsız, izole bir config store oluşturmak için.
createConfigStore,

// Varsayılan ayar şablonu (referans/inceleme amaçlı).
DEFAULT_SETTINGS,
};
