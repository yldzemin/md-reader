# MD Reader

GitHub'ın README görünümünü masaüstüne taşıyan Markdown okuyucu. Ubuntu 24.04 ve Windows 10/11 (x64).

## Kurulum

Paketler depoda bulunmaz, kaynaktan derlenir (Node.js 22 veya üstü gerekir):

```sh
git clone https://github.com/yldzemin/md-reader.git
cd md-reader
npm install
```

**Ubuntu**

```sh
npm run dist:linux
sudo apt install ./release/linux/md-reader-1.0.0-linux-amd64.deb
```

**Windows**

```sh
npm run dist:win
```

Ardından `release/win/md-reader-1.0.0-win-x64.exe` dosyasını çalıştır ya da kurulumsuz kullanmak için aynı klasördeki `.zip` dosyasını aç. İmzasız olduğu için SmartScreen uyarısı çıkabilir.

## Kısayollar

| Kısayol | İşlev |
|---|---|
| `Ctrl+O` / `Ctrl+Shift+O` | Dosya / klasör aç |
| `t` veya `Ctrl+P` | Dosyaya git |
| `Ctrl+F` | Sayfada bul |
| `Ctrl+U` | Önizleme / kod |
| `Ctrl+B` | Dosya ağacı |
| `Ctrl+Shift+L` | Ana hatlar |
| `Alt+←` / `Alt+→` | Geri / ileri |
| `Ctrl+Shift+E` | PDF olarak dışa aktar |
| `Ctrl+,` | Ayarlar (dil, tema) |
| `Ctrl` + tık | Yeni pencerede aç |

## Geliştirme

Node.js 22 veya üstü gerekir.

```sh
npm install
npm test
npm start
npm run dist:linux
npm run dist:win
```
