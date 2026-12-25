---
title: Örnek
tags: [markdown, github]
---
# MD Reader örneği :rocket:

GitHub'ın README görünümünü deneyen sayfa. **Kalın**, *italik*, ~~üstü çizili~~, ~tek tilde~, `kod`, <kbd>Ctrl</kbd>+<kbd>F</kbd>, www.example.com, H<sub>2</sub>O ve dipnot[^1].

> [!NOTE]
> Bilgi kutusu.

> [!TIP]
> İpucu kutusu.

> [!IMPORTANT]
> Önemli kutusu.

> [!WARNING]
> Uyarı kutusu.

> [!CAUTION]
> Dikkat kutusu.

> Sıradan alıntı.

## Kod

```js
// yorum
const greet = async (name) => `Merhaba ${name}`;
```

```diff
- eski satır
+ yeni satır
```

```zig
const std = @import("std");
```

## Tablo ve liste

| Sol | Orta | Sağ |
|:----|:----:|----:|
| a   | `b`  |   1 |
| c   | d    |  22 |

- [x] Tamamlandı
- [ ] Bekliyor
  1. iç içe
  2. liste

## Matematik

Satır içi $e^{i\pi}+1=0$, fiyat $5 ve $10 olarak kalır.

$$
\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}
$$

## Diyagram

```mermaid
graph LR
  A[Markdown] --> B{Tür?}
  B -->|metin| C[HTML]
  B -->|diyagram| D[SVG]
```

## Bağlantı ve görsel

[Kılavuz](docs/kilavuz.md#ikinci-bölüm) · [başa dön](#kod)

<p align="center"><img src="docs/logo.svg" width="96" alt="logo"></p>

<details><summary>Aç</summary>

Gizli **içerik**.

</details>

[^1]: Dipnot metni.
