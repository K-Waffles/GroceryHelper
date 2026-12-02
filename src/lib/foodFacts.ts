import { FK, diffDays } from './foodkeeper';
import type { GroceryItem } from '../types';

export interface FoodLook {
  e: string;
  key: string | null;
}

const RULES: Array<[RegExp, string, string | null]> = [
  [/leftover|main dish|casserole|entree|vacuum-packed dinner|kabob/, '🍱', null],
  [/canned goods/, '🥫', null],
  [/corned beef|pastrami/, '🥩', 'beef'],
  [/lemongrass/, '🌿', 'herbs'],
  [/broth|stock|soup|\bstews\b|bouillon|consomm/, '🍲', 'soup'],
  [/ice cream|sherbet|sorbet|ice pop/, '🍦', 'icecream'],
  [/cheesecake|\bcakes?\b|muffin|cupcake/, '🧁', null],
  [/\bpies?\b|pie crust|quiche/, '🥧', null],
  [/cookie|macaroon/, '🍪', null],
  [/doughnut|danish|pastry|pastries|eclair|cinnamon roll|croissant/, '🥐', null],
  [/chocolate/, '🍫', 'chocolate'],
  [/juice|\bnectar\b|cider|punch|fruit drink/, '🧃', 'juice'],
  [/coffee/, '☕', 'coffee'],
  [/\btea\b/, '🍵', 'tea'],
  [/wine/, '🍷', 'wine'],
  [/popcorn/, '🍿', null],
  [/tortilla|taco/, '🌮', 'tortilla'],
  [/salad|spring mix|slaw/, '🥗', 'salad'],
  [/strawberr/, '🍓', 'strawberry'],
  [/tomato/, '🍅', 'tomato'],
  [/cherr/, '🍒', 'cherry'],
  [/blueberr|raspberr|blackberr|boysenberr|cranberr|currant|berries/, '🫐', 'berries'],
  [/banana|plantain/, '🍌', 'banana'],
  [/avocado|guacamole/, '🥑', 'avocado'],
  [/pineapple/, '🍍', 'pineapple'],
  [/citrus|lemon|lime|orange|grapefruit|tangerine|clementine|kumquat|yuzu/, '🍋', 'citrus'],
  [/grape/, '🍇', 'grape'],
  [/apple/, '🍎', 'apple'],
  [/mango|papaya|passionfruit|guava/, '🥭', 'mango'],
  [/melon|cantaloupe|honeydew/, '🍉', 'melon'],
  [/peach|nectarine|plums?\b|(?<!prickly )pears?\b|apricot/, '🍑', 'peach'],
  [/kiwi/, '🥝', 'kiwi'],
  [/coconut/, '🥥', 'coconut'],
  [/peanut|almond|walnut|cashew|pecan|pistachio|macadamia|pine nut|\bnuts\b/, '🥜', 'nuts'],
  [/broccoli|cauliflower|brussels/, '🥦', 'broccoli'],
  [/spinach|lettuce|greens|kale|chard|arugula|bok choy|cabbage|radicchio/, '🥬', 'greens'],
  [/carrot|parsnip/, '🥕', 'carrot'],
  [/\bcorn\b/, '🌽', 'corn'],
  [/sweet potato|\byams?\b/, '🍠', 'sweetpotato'],
  [/potato/, '🥔', 'potato'],
  [/zucchini|cucumber/, '🥒', 'zucchini'],
  [/pumpkin|squash/, '🎃', 'pumpkin'],
  [/\bspices?\b|seasoning|garlic powder|onion powder|chili powder|black pepper|cinnamon|cumin|nutmeg|garam masala/, '🧂', 'spice'],
  [/jalap|hot pepper|serrano|habanero/, '🌶️', 'hotpepper'],
  [/\bpeppers?\b/, '🫑', 'pepper'],
  [/eggplant/, '🍆', 'eggplant'],
  [/mushroom/, '🍄', 'mushroom'],
  [/garlic/, '🧄', 'garlic'],
  [/onion|leek|shallot|scallion|chive/, '🧅', 'onion'],
  [/ginger/, '🌿', 'ginger'],
  [/cilantro|coriander/, '🌿', 'cilantro'],
  [/basil|parsley|mint|thyme|rosemary|oregano|lemongrass|herb/, '🌿', 'herbs'],
  [/edamame|\bbeans?\b|\bpeas?\b|lentil|chickpea|sprouts/, '🫘', 'beans'],
  [/shrimp|prawn|crayfish/, '🦐', 'shrimp'],
  [/lobster/, '🦞', 'lobster'],
  [/crab/, '🦀', 'crab'],
  [/oysters\b|clam|mussel|scallop|squid|shellfish/, '🦪', 'shellfish'],
  [/fish|salmon|tuna|\bcod\b|trout|anchov|herring|caviar|surimi/, '🐟', 'fish'],
  [/hummus|tahini|falafel/, '🥙', 'hummus'],
  [/pasta|noodle|spaghetti|macaroni/, '🍝', 'pasta'],
  [/\brice\b|quinoa/, '🍚', 'rice'],
  [/bagel/, '🥯', 'bagel'],
  [/bread|\bbuns?\b|rolls|baguette|sourdough/, '🍞', 'bread'],
  [/pizza/, '🍕', 'pizza'],
  [/yogurt|kefir/, '🥣', 'yogurt'],
  [/cheese|ricotta|mozzarella|cheddar|parmesan|brie|quark|curds/, '🧀', 'cheese'],
  [/buttermilk|milk|cream|half and half|half & half|creamer/, '🥛', 'milk'],
  [/butter|margarine|ghee/, '🧈', 'butter'],
  [/\beggs?\b/, '🥚', 'eggs'],
  [/bacon/, '🥓', 'bacon'],
  [/hot dog/, '🌭', null],
  [/chicken|turkey|poultry|duck|goose|\bhens?\b|capon|quail|pheasant|giblets|turducken/, '🍗', 'chicken'],
  [/sauce|salsa|ketchup|mustard|mayonnaise|dressing|relish|marinade|gravy|\bpaste\b|chutney|pesto|vinegar/, '🥫', 'sauce'],
  [/beef|steak|lamb|veal|pork|venison|bison|goat|\bham\b|sausage|chorizo|bratwurst|salami|prosciutto|pastrami|jerky|meat|rabbit|ribs/, '🥩', 'beef'],
  [/tofu|tempeh|\bsoy/, '🥢', 'tofu'],
  [/honey|syrup|molasses|\bjams?\b|jelly|preserves/, '🍯', 'honey'],
  [/olive|\boils?\b/, '🫒', 'olive'],
  [/cereal|granola|\boats?\b|oatmeal|grits|polenta/, '🥣', 'cereal'],
  [/flour|cornmeal|barley|\brye\b|spelt|farro|millet|sorghum|teff|amaranth|buckwheat|bulgur|wheat/, '🌾', 'grain'],
  [/chips|pretzel|cracker/, '🥨', null],
];

const CATS: Array<[RegExp, string, string]> = [
  [/^Dairy/, '🥛', 'c_dairy'],
  [/^Meat/, '🥩', 'c_meat'],
  [/^Poultry/, '🍗', 'c_poultry'],
  [/^Seafood/, '🐟', 'c_seafood'],
  [/^Vegetarian/, '🥢', 'c_veg_protein'],
  [/^Deli/, '🥪', 'c_deli'],
  [/Bakery|Refrigerated Dough/, '🍞', 'c_bakery'],
  [/Baking/, '🌾', 'c_baking'],
  [/^Grains/, '🌾', 'c_grains'],
  [/Fresh Fruits/, '🍎', 'c_fruit'],
  [/Fresh Vegetables/, '🥕', 'c_veg'],
  [/Frozen/, '🧊', 'c_frozen'],
  [/^Condiments/, '🥫', 'c_condiments'],
  [/^Shelf Stable/, '🥫', 'c_shelf'],
  [/^Beverages/, '🧃', 'c_drinks'],
];

export const FACTS: Record<string, string[]> = {
  soup: [
    'Stock is usually simmered from bones, while broth is made mostly from meat or vegetables.',
    'Many soups and stews taste even better the next day, once the flavours have had time to blend.',
  ],
  icecream: [
    'Ice cream is churned while it freezes so the ice crystals stay tiny and smooth.',
    'Sorbet has no dairy at all, while sherbet has a little.',
  ],
  chocolate: [
    'Chocolate comes from the seeds of the cacao tree.',
    'White chocolate has cocoa butter but no cocoa solids.',
  ],
  juice: [
    'Oranges are a natural cross between the pomelo and the mandarin.',
    "Store-bought juice is pasteurized so it's safe and keeps longer.",
  ],
  coffee: [
    'Coffee beans are the seeds of a cherry-like fruit.',
    'Coffee keeps its flavour longest in an airtight container away from light.',
  ],
  tea: [
    'Green, black and oolong tea all come from the same plant, Camellia sinensis.',
    'Herbal "teas" like peppermint aren\'t technically tea at all.',
  ],
  wine: [
    "Most of the world's wine comes from one grape species, Vitis vinifera.",
    'An opened bottle of wine keeps longer corked and in the fridge.',
  ],
  tortilla: [
    'People in Mesoamerica have been making corn tortillas for thousands of years.',
    'Flour tortillas are traditional in northern Mexico, where wheat grows well.',
  ],
  salad: [
    'The word salad comes from the Latin word for salt.',
    'Dressing a salad right before serving keeps the leaves crisp.',
  ],
  strawberry: [
    'A strawberry wears its seeds on the outside, about 200 of them.',
    "Botanically, strawberries aren't true berries, but bananas are.",
    'Strawberries are members of the rose family.',
  ],
  tomato: [
    "Tomatoes are botanically fruits; in fact, they're berries.",
    'In 1893 the US Supreme Court ruled that tomatoes count as vegetables for import taxes.',
    'Whole tomatoes keep their flavour best on the counter rather than in the fridge.',
  ],
  cherry: [
    'Cherries are stone fruits, cousins of plums, peaches and almonds.',
    'Sweet cherries and sour cherries are two different species.',
  ],
  berries: [
    'Blueberries are one of the few fruits native to North America.',
    'A raspberry is a cluster of tiny fruits called drupelets, each with its own seed.',
    'Fresh cranberries bounce and float, which is why bogs are flooded at harvest time.',
  ],
  banana: [
    'Botanically, a banana is a berry.',
    'Bananas curve because they grow upward, toward the sun.',
    'A banana plant is a giant herb, not a tree.',
  ],
  avocado: [
    'An avocado is a big berry with a single seed.',
    "Avocados only start to ripen after they're picked.",
    'Every Hass avocado traces back to one tree planted in California in the 1920s.',
  ],
  pineapple: [
    'A pineapple is lots of flowers fused together into one fruit.',
    'A pineapple plant takes about two years to grow a single fruit.',
  ],
  citrus: [
    'Oranges are a natural cross between the pomelo and the mandarin.',
    'Grapefruit got its name because it grows in clusters, like grapes.',
  ],
  grape: [
    'Grapes are true berries.',
    'Raisins are simply grapes that have been dried.',
  ],
  apple: [
    'Apples float because about a quarter of their volume is air.',
    'Apples belong to the rose family, along with pears and plums.',
    'Thousands of apple varieties are grown around the world.',
  ],
  mango: [
    'Mangoes are related to cashews and pistachios.',
    'The mango is the national fruit of India.',
  ],
  melon: [
    'Watermelon is about 92% water.',
    'Melons are in the same plant family as cucumbers and pumpkins.',
  ],
  peach: [
    'Nectarines are basically peaches without the fuzz, thanks to a single gene.',
    'Peaches, plums and apricots are all stone fruits.',
  ],
  kiwi: [
    'Kiwifruit used to be called Chinese gooseberry.',
    "Kiwifruit was renamed after New Zealand's national bird.",
  ],
  coconut: [
    "A coconut isn't a true nut; it's a fruit called a drupe.",
    'Coconut water is the clear liquid inside young green coconuts.',
  ],
  nuts: [
    "Peanuts aren't nuts; they're legumes, like beans and peas.",
    'Almonds are the seeds of a fruit closely related to peaches.',
    'Cashews grow hanging from the bottom of a fruit called a cashew apple.',
  ],
  broccoli: [
    'Broccoli, cabbage, kale and cauliflower are all the same plant species.',
    "The broccoli we eat is a bunch of tiny flower buds that haven't opened yet.",
  ],
  greens: [
    'Lettuce is in the same plant family as sunflowers.',
    'Spinach, a common salad green, is a close relative of beets and chard.',
    'Leafy greens stay crisp longer with a dry paper towel in the bag to soak up extra moisture.',
  ],
  carrot: [
    'The first cultivated carrots were purple or yellow, not orange.',
    'Most bagged baby carrots are regular carrots cut and peeled into little pieces.',
  ],
  corn: [
    'An ear of corn almost always has an even number of rows.',
    'Each strand of corn silk connects to a single kernel.',
  ],
  sweetpotato: [
    'Sweet potatoes are only distant relatives of regular potatoes.',
    'Sweet potatoes belong to the morning glory family.',
  ],
  potato: [
    'A potato is a tuber, a swollen underground stem.',
    'In 1995 potatoes became the first food grown in space.',
  ],
  zucchini: [
    'Zucchini is botanically a fruit.',
    'Zucchini flowers are edible too.',
  ],
  pumpkin: [
    'Pumpkins are a type of winter squash.',
    'Pumpkin and squash flowers are edible.',
  ],
  spice: [
    'Black pepper was once so valuable it was traded like money.',
    'Ground spices lose their flavour faster than whole ones.',
  ],
  hotpepper: [
    "A pepper's heat is measured in Scoville heat units.",
    "Most of a chili's heat is in the white ribs inside, not just the seeds.",
    'Jalapeños are named after Xalapa, a city in Mexico.',
  ],
  pepper: [
    'A green bell pepper is usually just an unripe red, yellow or orange one.',
    'Bell peppers are botanically fruits.',
  ],
  eggplant: [
    'Eggplants are berries, botanically speaking.',
    'Some early eggplants were small and white, which is how they got their English name.',
  ],
  mushroom: [
    'Mushrooms are fungi, which are closer relatives of animals than of plants.',
    'Mushrooms keep best in a paper bag in the fridge.',
  ],
  garlic: [
    'Garlic is a close relative of onions, leeks and chives.',
    'Each clove in a head of garlic can grow into a whole new plant.',
  ],
  onion: [
    'Cutting an onion releases a sulfur gas that makes your eyes water.',
    'People have been growing onions for thousands of years.',
  ],
  ginger: [
    'Ginger is a rhizome, an underground stem.',
    'Ginger is related to turmeric and cardamom.',
  ],
  cilantro: [
    'Cilantro and coriander come from the same plant: the leaves versus the seeds.',
    'Some people taste soap in cilantro, partly because of their genes.',
  ],
  herbs: [
    'Basil, mint, rosemary and thyme are all in the mint family.',
    'Many fresh herbs keep longer with their stems in a glass of water, like flowers.',
  ],
  beans: [
    'Beans and peas are legumes, which help put nitrogen back into the soil.',
    "Edamame are young soybeans picked while they're still green.",
  ],
  hummus: [
    'Hummus means "chickpeas" in Arabic.',
    'Classic hummus blends chickpeas with tahini, lemon and garlic.',
  ],
  pasta: [
    'Al dente means "to the tooth" in Italian.',
    'Fresh pasta cooks in just a few minutes, much faster than dried.',
  ],
  rice: [
    'Rice is a staple food for more than half the people on Earth.',
    'Brown rice keeps its bran layer, which white rice has polished off.',
  ],
  bagel: [
    "Bagels are boiled before they're baked, which gives them their chewy crust.",
    'An everything bagel is usually topped with sesame, poppy seeds, garlic, onion and salt.',
  ],
  bread: [
    'Bread goes stale faster in the fridge than on the counter.',
    'Sourdough rises with wild yeast and friendly bacteria instead of packaged yeast.',
  ],
  pizza: [
    "Pizza Margherita's red, white and green match the Italian flag.",
    'Leftover pizza keeps 3 to 4 days in the fridge.',
  ],
  yogurt: [
    'Yogurt is made by friendly bacteria that turn milk sugar into lactic acid.',
    'Greek yogurt is strained to remove much of its whey, which makes it thick.',
  ],
  cheese: [
    'It takes about 10 pounds of milk to make one pound of cheese.',
    'Cheddar is named after the village of Cheddar in England.',
    'Mozzarella was first made from water buffalo milk.',
  ],
  milk: [
    "Milk is homogenized so the cream doesn't rise to the top.",
    'Half-and-half is a mix of milk and cream.',
  ],
  butter: [
    'It takes about 21 pounds of milk to make a pound of butter.',
    'Butter is made by churning cream until the fat clumps together.',
  ],
  eggs: [
    "Brown and white eggs are the same inside; shell colour depends on the hen's breed.",
    'An eggshell has thousands of tiny pores.',
    'A fresh egg sinks in water, while an older one tends to float.',
  ],
  bacon: [
    'In the US, bacon is usually made from pork belly.',
    'Bacon is cured with salt, which is how people kept it before fridges.',
  ],
  chicken: [
    'Chicken thighs are dark meat because those muscles work harder and store more oxygen.',
    'The USDA safe cooking temperature for chicken is 165°F.',
    'Rotisserie means cooked on a turning spit.',
  ],
  sauce: [
    'Salsa simply means "sauce" in Spanish.',
    'Ketchup was sold as a medicine in the 1830s.',
  ],
  fish: [
    'Fresh fish should smell like the sea, not fishy.',
    'Fish is done when it turns opaque and flakes easily with a fork.',
    'Wild salmon get their pink colour from the krill and shrimp they eat.',
  ],
  shrimp: [
    'Shrimp turn pink when cooked because heat frees a red pigment called astaxanthin.',
  ],
  lobster: [
    'Lobster was once so plentiful in New England that it was considered cheap food.',
  ],
  crab: [
    'Crabs usually walk sideways because of the way their legs bend.',
  ],
  shellfish: ['An oyster can filter about 50 gallons of water a day.'],
  beef: [
    '"80/20" ground beef means 80% lean meat and 20% fat.',
    'The USDA safe cooking temperature for ground beef is 160°F.',
  ],
  tofu: [
    'Tofu is made a bit like cheese: soy milk is curdled and pressed into blocks.',
    'Extra-firm tofu has had more water pressed out than silken tofu.',
  ],
  honey: [
    'Sealed honey can last for years because it holds so little water.',
    'Bees visit millions of flowers to make one pound of honey.',
  ],
  olive: [
    "Olives are fruits, and fresh ones are too bitter to eat until they're cured.",
    'Extra virgin olive oil is pressed without heat or chemicals.',
  ],
  cereal: ['Rolled oats are oat kernels that have been steamed and flattened.'],
  grain: ['Whole wheat flour keeps the bran and germ that white flour removes.'],
  c_dairy: ['Pasteurization, used on most milk today, is named after Louis Pasteur.'],
  c_meat: ['Keeping raw meat on the bottom shelf stops its juices dripping onto other food.'],
  c_poultry: ['The USDA safe cooking temperature for all poultry is 165°F.'],
  c_seafood: ['Fresh seafood should smell like the sea, not fishy.'],
  c_veg_protein: ['Tofu, tempeh, miso and edamame all come from soybeans.'],
  c_deli: ['Deli is short for delicatessen, from a German word for fine foods.'],
  c_bakery: ['Bread goes stale faster in the fridge than on the counter.'],
  c_baking: ['Baking soda needs an acid to make bubbles; baking powder brings its own.'],
  c_grains: ['Whole grains keep all three parts of the kernel: bran, germ and endosperm.'],
  c_fruit: ["Some fruits, like bananas, avocados and pears, keep ripening after they're picked."],
  c_veg: ['The crisper drawer holds in moisture, which helps vegetables stay crisp longer.'],
  c_frozen: ['Food kept at 0°F stays safe indefinitely; freezer times are about taste and texture.'],
  c_condiments: ['Ketchup was sold as a medicine in the 1830s.'],
  c_shelf: ['Canning was invented in the early 1800s to help feed French troops.'],
  c_drinks: ["Store-bought juice is pasteurized so it's safe and keeps longer."],
};

const lookCache = new Map<string, FoodLook>();

export function foodLook(fkId: number | null, name: string): FoodLook {
  const ck = `${fkId ?? ''}|${name}`;
  const cached = lookCache.get(ck);
  if (cached) return cached;

  const row = fkId != null && FK[fkId] ? FK[fkId] : null;
  const findRule = (s?: string) => (s ? RULES.find(([re]) => re.test(s)) : null);
  const findCat = (s?: string) => (s ? CATS.find(([re]) => re.test(s)) : null);

  const m =
    findRule(row?.[0].toLowerCase()) ||
    findCat(row?.[1]) ||
    findRule(String(name || '').toLowerCase());
  const look: FoodLook = m ? { e: m[1], key: m[2] } : { e: '🛒', key: null };
  lookCache.set(ck, look);
  return look;
}

function hashOf(s: string): number {
  let n = 0;
  for (const c of String(s)) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return n;
}

export function factsFor(i: GroceryItem): string[] {
  const look = foodLook(i.fkId, i.name);
  if (look.key && FACTS[look.key]) return FACTS[look.key];
  const cat =
    i.fkId != null && FK[i.fkId] ? CATS.find(([re]) => re.test(FK[i.fkId!][1])) : null;
  return cat && FACTS[cat[2]]
    ? FACTS[cat[2]]
    : [`Your dates come from the USDA FoodKeeper, which covers ${FK.length} foods.`];
}

export function factFor(i: GroceryItem, turn = 0): string {
  const f = factsFor(i);
  return f[(hashOf(i.id) + turn) % f.length];
}

export function buildFunPool(
  activeItems: GroceryItem[],
  todayIso: string,
  haul: { date: string; ids: string[] } | null
): Array<{ item: GroceryItem; text: string }> {
  const fresh = haul?.date === todayIso ? haul.ids : [];
  const sorted = [...activeItems].sort(
    (a, b) =>
      (fresh.includes(b.id) ? 1 : 0) - (fresh.includes(a.id) ? 1 : 0) ||
      diffDays(a.expires, todayIso) - diffDays(b.expires, todayIso)
  );
  const seen = new Set<string>();
  const foods = sorted.filter((i) => {
    const k = foodLook(i.fkId, i.name).key || i.name.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const pairs: Array<{ item: GroceryItem; text: string }> = [];
  const texts = new Set<string>();
  const rounds = Math.max(0, ...foods.map((i) => factsFor(i).length));

  for (let r = 0; r < rounds; r++) {
    for (const i of foods) {
      const f = factsFor(i);
      if (r >= f.length) continue;
      const t = f[(hashOf(i.id) + r) % f.length];
      if (!texts.has(t)) {
        texts.add(t);
        pairs.push({ item: i, text: t });
      }
    }
  }
  return pairs;
}
