// History (tools/upgrade/history/26.3): a one-off from the 26.3 round, kept as a worked example; not part of the tooling.
// One-off: 26.3 item data component changes (slice-3 audit, checked against the jar).
// usage: node patch-26.3-slice3.js <proto.yml> <component-order-26.3.txt>
// The order file is the minecraft:data_component_type registry from the 26.3 data reports.
const fs = require('fs')
const [file, orderFile] = process.argv.slice(2)
let s = fs.readFileSync(file, 'utf8')
if (s.includes('\r\n')) throw new Error('expected LF line endings')
function rep (a, b) {
  const i = s.indexOf(a)
  if (i < 0 || s.indexOf(a, i + 1) >= 0) throw new Error('need exactly one match: ' + a.slice(0, 80))
  s = s.slice(0, i) + b + s.slice(i + a.length)
}
// SlotComponentType: the 26.3 registry order
const header = '   SlotComponentType: varint =>\n'
const start = s.indexOf(header) + header.length
let end = start
const old = []
while (s.slice(end).startsWith('      - ')) { const nl = s.indexOf('\n', end); old.push(s.slice(end + 8, nl)); end = nl + 1 }
const order = fs.readFileSync(orderFile, 'utf8').trim().split('\n')
const kept = order.filter(n => old.includes(n))
if (kept.join() !== old.filter(n => order.includes(n)).join()) throw new Error('existing components reordered')
console.log('components removed:', old.filter(n => !order.includes(n)).join(' '), '| added:', order.filter(n => !old.includes(n)).join(' '))
s = s.slice(0, start) + order.map(n => '      - ' + n + '\n').join('') + s.slice(end)

const swing = (indent) => ['type: varint =>', '   - none', '   - whack', '   - stab', 'duration: varint'].map(l => indent + l).join('\n')
// swing_animation became attack_animation + interact_animation (same SwingAnimation codec)
rep(`         if swing_animation:
${swing('            ')}
`, `         if attack_animation:
${swing('            ')}
         if interact_animation:
${swing('            ')}
         # BlockTransformer registry id
         if block_transformer: varint
         if villager_food:
            nutrition: varint
`)
rep(`         if dyed_color: i32
         if map_color: i32
`, `         if dyed_color: i32
`)
// PotDecorations: four optional item stacks
rep(`         if pot_decorations:
            # The ID of the items in the item registry.
            decorations: varint[]varint
`, `         if pot_decorations:
            back?: ItemStackTemplate
            left?: ItemStackTemplate
            right?: ItemStackTemplate
            front?: ItemStackTemplate
`)
rep(`               ticksInHive: varint
               minTicksInHive: varint
`, `               ticksInHive: varint
               minTicksInHive: varint
         if sulfur_cube_content: ItemStackTemplate
`)
rep(`         if break_sound: ItemSoundHolder
`, `         if break_sound: ItemSoundHolder
         if compostable:
            layers: ResolvableInt
         if cooking_fuel:
            burnTime: ResolvableInt
            speedMultiplier: ResolvableFloat
         if brewing_fuel:
            uses: ResolvableInt
            speedMultiplier: ResolvableFloat
         if mob_visibility:
            targetingEntityTypes: IDSet
            visibility: f32
`)
rep(`         if shulker/color: DyeColor
`, `         if shulker/color: DyeColor
         # DecoratedPotPatterns registry id
         if provides_pottery_pattern: varint
         if sign_text_front: SignTextData
         if sign_text_back: SignTextData
         if waxed: void
         if cushion/color: DyeColor
`)
// TrimMaterial: (Identifier paletteId, Component description)
rep(`   ArmorTrimMaterial:
      assetBase: string
      overrideArmorAssets: []varint
         key: string
         value: string
      description: anonymousNbt
`, `   ArmorTrimMaterial:
      paletteId: string
      description: anonymousNbt
`)
// Instrument: durabilityDamage between range and description; new shared types after it
rep(`      useDuration: f32
      range: f32
      description: anonymousNbt
`, `      useDuration: f32
      range: f32
      durabilityDamage: varint
      description: anonymousNbt

   # ByteBufCodecs.either: true = constant, false = reference to a context provider (ResourceKey)
   ResolvableInt:
      isConstant: bool
      value: isConstant ?
         if true: i32
         if false: string

   ResolvableFloat:
      isConstant: bool
      value: isConstant ?
         if true: f32
         if false: string

   # SignText: 4 lines, optional filtered lines, dye colour, glowing
   SignTextData:
      messages: ["array", { "count": 4, "type": "anonymousNbt" }]
      filteredMessages?: ["array", { "count": 4, "type": "anonymousNbt" }]
      color: DyeColor
      hasGlowingText: bool
`)
// SlotDisplay$TagSlotDisplay: a HolderSet of items instead of a tag id
rep(`         if item_stack: ItemStackTemplate
         if tag: string
`, `         if item_stack: ItemStackTemplate
         if tag: IDSet
`)
fs.writeFileSync(file, s)
console.log('patched')
