# Style lookbook asset

- Mode: built-in `image_gen.imagegen`; new image generation, no external images or references.
- Source contact sheet: `public/images/style-lookbook.png`. The app gallery displays the cropped WebP assets in `public/images/looks/`.
- Actual dimensions: 1536 × 1024 pixels; PNG.
- Subject: eight fully clothed adult fashion models, arranged in four columns and two rows.
- Row-major order: minimalist tailoring, cream natural knit/linen, navy stripe/denim, olive outdoor, blush romantic, charcoal avant-garde, red/cobalt streetwear, brown vintage.
- AI-generated editorial reference images; these are curated example looks, not photographs of the user or generated try-on results.
- Visual inspection: eight intended outfits present; heads and complete footwear fit inside panels; no logos, text, or watermarks. The generated horizontal row boundary is approximately 48% of total height (about 489 px), rather than an exact 50%; use per-row clipping/background sizing if exact isolated cards are needed. Columns are approximately equal quarters.

## Final prompt

```text
Use case: photorealistic-natural
Asset type: ONE production fashion lookbook contact sheet, consumed by a web prototype as a 4 columns x 2 rows CSS sprite.
Primary request: Create a photorealistic premium editorial fashion contact sheet with exactly EIGHT equally sized rectangular portrait panels arranged in a perfectly regular 4-column by 2-row grid. Overall landscape 3072 x 2048 composition if possible, each panel 3:4 portrait. NO gutters, NO borders, NO margins, NO text, NO labels, NO logos, NO watermark. Images fill every equal cell right to its edges. Every cell contains exactly one adult model's complete full body, from head to complete shoes, with comfortable small headroom and footroom, photographed standing on a warm neutral seamless studio background. Fashion and complete silhouettes must be easy to read.
Subjects: A thoughtful varied cast of adult models with varied genders and builds, natural skin texture, confident understated editorial poses. Every model fully dressed in tasteful everyday outfits.
Exact panel order, left to right then top row before bottom row:
TOP LEFT PANEL 0: black-and-white minimalist tailored city outfit, black clean blazer, white top, straight tailored black trousers, refined shoes.
TOP PANEL 1: cream natural relaxed outfit with soft textured knit and linen loose trousers.
TOP PANEL 2: navy striped shirt and blue denim, fresh understated urban casual.
TOP RIGHT PANEL 3: olive outdoor technical layered outfit, practical gorpcore jacket and pants, grounded outdoor footwear.
BOTTOM LEFT PANEL 4: cream and blush romantic flowing modest midi dress, refined drape and subtle texture, low elegant shoes.
BOTTOM PANEL 5: charcoal asymmetrical avant-garde full outfit, sculptural architectural layers, dark shoes.
BOTTOM PANEL 6: saturated red and cobalt blue bold streetwear, balanced graphic blocks and relaxed silhouette.
BOTTOM RIGHT PANEL 7: warm brown vintage layered outfit, corduroy/tweed textures, retro everyday tailoring.
Scene/backdrop: consistent warm beige-grey seamless studio background and grounded floor across all panels.
Lighting/mood: soft natural studio daylight, quiet premium fashion editorial, accurate colors, realistic fabrics and well resolved hands and footwear.
Constraints: exactly 4 columns x 2 rows with perfectly aligned panel boundaries, no extra people or clothing crossing panel boundaries, no graphic design, no drawn illustrations, no interface, no typography. This single contact sheet must work when each eighth is independently shown in a 3:4 card.
```
