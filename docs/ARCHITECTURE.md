# Jarvis Architecture

## Amaç
Jarvis, Android üzerinde çalışan, kişisel, modüler ve geliştirilebilir bir yapay zekâ asistanıdır.

## Modüller

- Core: Ana sistem
- Memory: Hafıza
- AI: Yapay zekâ motoru
- GitHub: Repo yönetimi
- Study: YKS koçu
- Game: Oyun geliştirme
- Android: Telefon entegrasyonu
- Voice: Sesli komut
- API: Dış bağlantılar
- UI: Kullanıcı arayüzü
- Plugins: Eklentiler

## Kurallar

Her modül bağımsızdır.

Hiçbir modül doğrudan diğer modülün kodunu değiştirmez.

İletişim sadece Core üzerinden yapılır.
