# Hiosis visual assets

Hiosis is the public product name; Immortalz Gaming is the parent/operator. The user supplied the white/silver/red Hiosis flyer and tactical character reference on 2026-11-17.

- `apps/web/components/brand.tsx`: editable vector interpretation of the flyer's faceted red/black Hiosis mark, Hiosis wordmark, parent attribution and Solana network badge. This is a reconstruction from the supplied raster reference, not an original vector master.
- `apps/web/public/images/arena-operator.png`: regenerated character with alpha transparency, consumed through Next.js Image for responsive delivery. Built-in imagegen was used; no CLI/API fallback was used.
- Display fonts and original licenses: `apps/web/app/fonts/`.

The arena uses the flyer copy: “Bridging Web2 gamers into Web3 gaming”, “Same games. Bigger possibilities.” and “Step into Web3”. Solana is the selected chain; the network badge is not a claim of sponsorship or partnership. No additional product features, integrations or live tournaments are implied by the artwork.

## Character generation prompt

Use case: stylized-concept. Asset: transparent character cutout for the right side of a Hiosis competitive gaming website hero. Use the supplied character as the visual reference: a realistic tactical gaming operator with black knit cap, wraparound dark red sunglasses, over-ear communications headset and boom mic, skull-pattern face covering, charcoal tactical jacket, armored vest and gloves, holding a detailed rifle diagonally downward across the torso in a relaxed promotional pose. Regenerate a polished original high-detail 3D/cinematic game key-art version with the same overall styling and silhouette, waist-up to upper thighs, full head and shoulders visible with a small margin around edges. Three-quarter stance looking slightly toward the left where page text will sit. Neutral white studio frontal lighting and strong red rim light from the right, crisp charcoal fabric details, photorealistic materials. Transparent background with clean alpha edges, no background scene, no white rectangle, no words, no logos, no Solana mark, no watermark, no border. Only the single character; no extra people. This will be composited over white/silver diagonal panels and a red glow by CSS. Portrait composition.

Source output: `C:/Users/H P W O L F/.codex/generated_images/01a1dbdc-5c24-73b2-a8b2-c091fbec551b/exec-ce9b682e-527f-45fd-9648-ebf37293b8f7.png`. The original is preserved; the project copy is the runtime asset. The generation requested a transparent background, confirmed in the output's RGBA channel.
