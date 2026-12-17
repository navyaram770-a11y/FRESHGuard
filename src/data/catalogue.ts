export interface StoreLink {
  name: string;
  url: string;
  note: string;
  deliverySpeed: string;
}

export interface MarketProduct {
  name: string;
  category: string;
  unit: string;
  price: number;
}

export const SUPERMARKET_STORES: StoreLink[] = [
  { name: 'BigBasket', url: 'https://www.bigbasket.com/', note: 'Full-basket online supermarket', deliverySpeed: 'Scheduled & Express' },
  { name: 'Blinkit', url: 'https://blinkit.com/', note: 'Instant fresh produce & pantry', deliverySpeed: '10–15 min delivery' },
  { name: 'Zepto', url: 'https://www.zeptonow.com/', note: 'Quick-commerce groceries', deliverySpeed: '10 min delivery' },
  { name: 'JioMart', url: 'https://www.jiomart.com/', note: 'Value staples & household', deliverySpeed: 'Same-day delivery' },
  { name: 'DMart Ready', url: 'https://www.dmart.in/', note: 'Everyday bulk & dry goods', deliverySpeed: 'Pickup & home delivery' },
];

export const MARKET_SHELF_DAYS: Record<string, number> = {
  Vegetables: 5,
  Fruits: 7,
  'Dry Fruits': 180,
  'Junk Food': 90,
  Dairy: 5,
  Bakery: 4,
  Grains: 180,
  Other: 30,
};

const RAW_MARKET_DATA: Record<string, Array<[string, string, number]>> = {
  Vegetables: [
    ['Tomato', 'kg', 35], ['Potato', 'kg', 32], ['Onion', 'kg', 38], ['Carrot', 'kg', 55],
    ['Cucumber', 'kg', 35], ['Green chilli', '250 g', 18], ['Capsicum', 'kg', 75], ['Cauliflower', 'piece', 45],
    ['Cabbage', 'piece', 35], ['Brinjal', 'kg', 45], ['Ladies finger / Okra', 'kg', 55], ['Bottle gourd', 'piece', 40],
    ['Ridge gourd', 'kg', 55], ['Bitter gourd', 'kg', 60], ['Pumpkin', 'kg', 35], ['Drumstick', '250 g', 35],
    ['Beans', 'kg', 85], ['Cluster beans', 'kg', 70], ['Green peas', 'kg', 90], ['Sweet corn', 'piece', 30],
    ['Beetroot', 'kg', 45], ['Radish', 'kg', 35], ['Turnip', 'kg', 45], ['Spinach', 'bunch', 25],
    ['Amaranth leaves', 'bunch', 25], ['Methi leaves', 'bunch', 25], ['Coriander leaves', 'bunch', 15],
    ['Mint leaves', 'bunch', 15], ['Curry leaves', 'bunch', 12], ['Spring onion', 'bunch', 30],
    ['Lettuce', 'piece', 55], ['Broccoli', 'piece', 70], ['Mushroom', '200 g', 55], ['Garlic', '250 g', 45],
    ['Ginger', '250 g', 35], ['Sweet potato', 'kg', 45], ['Raw banana', 'kg', 45], ['Yam', 'kg', 55],
    ['Ash gourd', 'kg', 35], ['Snake gourd', 'kg', 50], ['Chow chow / Chayote', 'kg', 40],
    ['Ivy gourd', 'kg', 55], ['Colocasia / Arbi', 'kg', 45], ['Leek', 'bunch', 50], ['Zucchini', 'kg', 90],
    ['Avocado', 'piece', 90], ['Red cabbage', 'piece', 65], ['Celery', 'bunch', 45], ['Lemon', 'kg', 80], ['Shallots', 'kg', 70],
  ],
  Fruits: [
    ['Banana', 'dozen', 55], ['Apple', 'kg', 150], ['Orange', 'kg', 90], ['Sweet lime / Mosambi', 'kg', 75],
    ['Mango', 'kg', 120], ['Papaya', 'kg', 45], ['Watermelon', 'kg', 35], ['Muskmelon', 'kg', 50],
    ['Grapes', '500 g', 65], ['Pomegranate', 'kg', 180], ['Guava', 'kg', 65], ['Pineapple', 'piece', 65],
    ['Chikoo / Sapota', 'kg', 70], ['Pear', 'kg', 150], ['Kiwi', '3 pieces', 120], ['Strawberry', '200 g', 110],
    ['Blueberry', '125 g', 250], ['Dragon fruit', 'piece', 75], ['Plum', '500 g', 100], ['Peach', '500 g', 110],
    ['Litchi', '500 g', 130], ['Jackfruit', 'kg', 70], ['Custard apple', 'kg', 100], ['Coconut', 'piece', 35],
    ['Tender coconut', 'piece', 45], ['Lime', '250 g', 25], ['Amla / Indian gooseberry', '250 g', 35],
    ['Jamun', '500 g', 90], ['Fresh Fig / Anjeer', '250 g', 150], ['Rambutan', '500 g', 180],
    ['Passion fruit', '250 g', 100], ['Persimmon', 'piece', 100], ['Apricot fresh', '500 g', 140],
    ['Cranberry fresh', '125 g', 220], ['Blackberries', '125 g', 220], ['Raspberries', '125 g', 250],
    ['Grapefruit', 'piece', 90], ['Kinnow', 'kg', 80], ['Ber / Indian jujube', 'kg', 60], ['Wood apple / Bael', 'piece', 35],
  ],
  'Dry Fruits': [
    ['Almonds', '250 g', 220], ['Cashews', '250 g', 240], ['Pistachios', '200 g', 260], ['Walnuts', '200 g', 280],
    ['Raisins', '250 g', 95], ['Black raisins', '250 g', 120], ['Dates', '500 g', 160], ['Seedless dates', '500 g', 220],
    ['Dried figs / Anjeer', '200 g', 260], ['Dried apricots', '200 g', 190], ['Prunes', '200 g', 180],
    ['Dried cranberries', '200 g', 210], ['Dried blueberries', '100 g', 260], ['Dried cherries', '100 g', 240],
    ['Dried mango', '100 g', 150], ['Dried pineapple', '100 g', 130], ['Dried kiwi', '100 g', 180],
    ['Dried coconut chips', '100 g', 80], ['Fox nuts / Makhana', '100 g', 110], ['Roasted makhana', '100 g', 140],
    ['Peanuts', '500 g', 85], ['Roasted peanuts', '200 g', 55], ['Hazelnuts', '200 g', 280],
    ['Pecans', '100 g', 220], ['Macadamia nuts', '100 g', 300], ['Brazil nuts', '100 g', 250],
    ['Pine nuts', '100 g', 350], ['Melon seeds', '100 g', 75], ['Pumpkin seeds', '100 g', 110],
    ['Sunflower seeds', '100 g', 70], ['Chia seeds', '200 g', 120], ['Flax seeds', '200 g', 65],
    ['Sesame seeds', '200 g', 75], ['Watermelon seeds', '100 g', 90], ['Trail mix', '200 g', 160],
    ['Mixed dry fruits', '250 g', 240], ['Apricot kernels', '100 g', 120], ['Dry dates / Chuwara', '250 g', 100],
    ['Dried mulberries', '100 g', 160], ['Dried coconut', '250 g', 95],
  ],
  'Junk Food': [
    ['Potato chips', 'pack', 20], ['Masala chips', 'pack', 20], ['Tortilla chips', '150 g', 65], ['Nachos', '150 g', 70],
    ['Cheese puffs', 'pack', 20], ['Corn puffs', 'pack', 20], ['Popcorn salted', 'pack', 30], ['Microwave popcorn', 'pack', 65],
    ['Instant noodles', 'pack', 15], ['Cup noodles', 'cup', 45], ['Instant pasta', 'pack', 55], ['Macaroni snack', 'pack', 45],
    ['Chocolate bar', 'piece', 40], ['Chocolate wafer', 'pack', 20], ['Chocolate biscuits', 'pack', 35],
    ['Cream biscuits', 'pack', 30], ['Cookies', 'pack', 40], ['Sandwich biscuits', 'pack', 30],
    ['Potato crackers', 'pack', 25], ['Salted crackers', 'pack', 25], ['Cheese crackers', 'pack', 35],
    ['Pretzels', 'pack', 60], ['French fries frozen', '400 g', 110], ['Frozen nuggets', 'pack', 160],
    ['Frozen pizza', 'piece', 180], ['Burger patty frozen', 'pack', 140], ['Samosa frozen', 'pack', 100],
    ['Spring rolls frozen', 'pack', 130], ['Garlic bread', 'pack', 90], ['Donut', 'piece', 45],
    ['Cupcake', 'piece', 35], ['Brownie packaged', 'piece', 50], ['Candy', 'pack', 10], ['Gummy sweets', 'pack', 30],
    ['Ice cream cup', 'cup', 40], ['Ice cream tub', '500 ml', 150], ['Soft drink', '750 ml', 45],
    ['Energy drink', '250 ml', 110], ['Packaged fruit drink', '200 ml', 20], ['Sweetened iced tea', '500 ml', 50],
    ['Chocolate spread', '200 g', 110], ['Peanut butter sweetened', '340 g', 180], ['Bhujia', '200 g', 55],
    ['Sev', '200 g', 50], ['Chakli', '200 g', 65], ['Papad snack', 'pack', 45], ['Wafers', 'pack', 20],
  ],
  Dairy: [
    ['Milk', 'litre', 58], ['Curd', '500 g', 42], ['Paneer', '200 g', 85],
    ['Cheese slices', 'pack', 110], ['Butter', '100 g', 60], ['Buttermilk', '500 ml', 25], ['Yogurt', 'cup', 30],
  ],
  Bakery: [
    ['Bread', 'pack', 40], ['Whole wheat bread', 'pack', 50], ['Buns', 'pack', 35], ['Pav', 'pack', 30],
  ],
  Grains: [
    ['Rice', 'kg', 68], ['Toor dal', 'kg', 165], ['Moong dal', 'kg', 125], ['Chana dal', 'kg', 95],
    ['Wheat flour / Atta', 'kg', 45], ['Ragi flour', 'kg', 65], ['Oats', '500 g', 90],
  ],
  Other: [
    ['Eggs', '6 pcs', 48], ['Cooking oil', 'litre', 145], ['Sugar', 'kg', 48], ['Salt', 'kg', 22], ['Honey', '250 g', 110],
  ],
};

export const MARKET_CATEGORIES = Object.keys(RAW_MARKET_DATA);

export const SUPERMARKET_PRODUCTS: MarketProduct[] = Object.entries(RAW_MARKET_DATA).flatMap(
  ([category, items]) => items.map(([name, unit, price]) => ({ name, category, unit, price }))
);
