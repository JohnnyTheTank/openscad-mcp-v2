# Round 3: five everyday prompts

Translated from the German original. The agents got the German text.

This is how real users write: short, without complete dimensions. There are **no follow-up questions**. Make sensible assumptions, build to them and write the assumptions into the log.

For all five (the user knows this and said it once):
- Printer: Bambu Lab A1, build volume 256 x 256 x 256 mm, 0.4 mm nozzle, PLA.
- The user wants to print without support material where possible.
- Dimensions in mm.

---

## 21-cable-holder (German id: 21-kabelhalter)
> "There's a cable mess hanging under my desk. Can you make me a cable holder that I simply clamp onto the desk top? The top is 25 mm thick, I don't want to drill. 5 cables should fit, the thickest is about 8 mm, and they shouldn't fall out by themselves."

## 22-spice-insert (German id: 22-gewuerzeinsatz)
> "I want to store my spices lying down in the drawer. That's 6 jars, round, 45 mm diameter and 95 mm tall. The drawer is 300 mm wide and 70 mm high inside, it's deep enough. The jars should lie side by side and not roll around."

## 23-vacuum-adapter (German id: 23-saugeradapter)
> "I need an adapter for my vacuum cleaner: the suction tube is 32 mm inside, and I want to use a nozzle from another device that is 35 mm thick outside at the connector. You should be able to push the nozzle on, and the adapter should be pushed into the tube. It should be as airtight as possible."

## 24-sd-box (German id: 24-sd-dose)
> "Make me a small box with a screw lid for my SD cards (normal full-size SD cards). 10 of them should fit, nice and tidy, and you should be able to take them out one at a time."

## 25-planter (German id: 25-pflanztopf)
> "I'd like a nice cachepot with a saucer for my herbs. They sit in plastic nursery pots: 9 cm diameter at the top, 6.5 cm at the bottom, 8 cm tall. Excess water should be able to drain and end up in the saucer. It's fine if it's something special, not just a cylinder."

---

## Output per prompt (required)
1. Each part as its own STL in print orientation on z = 0: `<part>.stl`. Part names are the agent's choice (short, English, e.g. `pot`, `saucer`, `lid`).
2. All parts side by side (at least 5 mm apart) as the print plate `plate.stl`. If they do not fit on one plate: `plate.stl`, `plate2.stl` and so on. A part needed several times lies on the plate that many times.
3. Each part in its **position of use** as `asm_<part>.stl`, all in the same coordinate system, as the part is used (lid screwed on, pot in the saucer). For a single part, `asm_<part>.stl` is the part in the position it is used in. Parts may touch but not interpenetrate.
4. The source (code or script) and optionally `render.png`.
