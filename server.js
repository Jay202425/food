import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const publicDir = join(__dirname, 'public');
const dataDir = join(__dirname, 'data');
const dbPath = join(dataDir, 'delivery.sqlite');
const port = Number(process.env.PORT || 5176);

if (!existsSync(dataDir)) {
  mkdirSync(dataDir, { recursive: true });
}

const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS restaurants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    cuisine TEXT NOT NULL,
    rating REAL NOT NULL,
    delivery_minutes INTEGER NOT NULL,
    delivery_fee REAL NOT NULL,
    image TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    restaurant_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    price REAL NOT NULL,
    category TEXT NOT NULL,
    FOREIGN KEY (restaurant_id) REFERENCES restaurants(id)
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    address TEXT NOT NULL,
    total REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'Preparing',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    menu_item_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    price REAL NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id),
    FOREIGN KEY (menu_item_id) REFERENCES menu_items(id)
  );
`);

const restaurantCount = db.prepare('SELECT COUNT(*) AS count FROM restaurants').get().count;
if (restaurantCount === 0) {
  const insertRestaurant = db.prepare(`
    INSERT INTO restaurants (name, cuisine, rating, delivery_minutes, delivery_fee, image)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertItem = db.prepare(`
    INSERT INTO menu_items (restaurant_id, name, description, price, category)
    VALUES (?, ?, ?, ?, ?)
  `);

  const seed = [
    {
      restaurant: ['Saffron Street', 'Indian', 4.8, 28, 3.5, 'linear-gradient(135deg, #b91c1c, #f59e0b)'],
      items: [
        ['Butter Chicken Bowl', 'Creamy tomato curry with basmati rice and pickled onion.', 14.5, 'Popular'],
        ['Paneer Tikka Wrap', 'Charred paneer, mint chutney, crunchy salad, warm flatbread.', 11.25, 'Wraps'],
        ['Mango Lassi', 'Chilled yogurt drink with mango and cardamom.', 4.75, 'Drinks']
      ]
    },
    {
      restaurant: ['Nori House', 'Japanese', 4.7, 24, 4, 'linear-gradient(135deg, #0f766e, #38bdf8)'],
      items: [
        ['Salmon Poke Bowl', 'Sushi rice, salmon, edamame, cucumber, ponzu, sesame.', 16.75, 'Bowls'],
        ['Chicken Katsu Bento', 'Crispy chicken, rice, slaw, pickles, katsu sauce.', 15.25, 'Bento'],
        ['Miso Soup', 'White miso broth, tofu, wakame, green onion.', 4.25, 'Sides']
      ]
    },
    {
      restaurant: ['Fiamma Pizza', 'Italian', 4.6, 32, 2.5, 'linear-gradient(135deg, #166534, #dc2626)'],
      items: [
        ['Margherita Pizza', 'Tomato, mozzarella, basil, olive oil, blistered crust.', 13.95, 'Pizza'],
        ['Spicy Diavola', 'Pepperoni, chili honey, mozzarella, San Marzano tomato.', 15.95, 'Pizza'],
        ['Tiramisu Cup', 'Mascarpone cream, espresso-soaked sponge, cocoa.', 6.5, 'Dessert']
      ]
    },
    {
      restaurant: ['Green Fork', 'Healthy', 4.5, 20, 3, 'linear-gradient(135deg, #15803d, #84cc16)'],
      items: [
        ['Harvest Salad', 'Roasted squash, quinoa, greens, feta, pumpkin seeds.', 12.75, 'Salads'],
        ['Avocado Grain Bowl', 'Brown rice, avocado, chickpeas, tahini lemon dressing.', 13.25, 'Bowls'],
        ['Cold Press Juice', 'Apple, cucumber, lemon, ginger, mint.', 5.5, 'Drinks']
      ]
    }
  ];

  for (const entry of seed) {
    const result = insertRestaurant.run(...entry.restaurant);
    for (const item of entry.items) {
      insertItem.run(result.lastInsertRowid, ...item);
    }
  }
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1_000_000) {
      throw new Error('Request body is too large.');
    }
  }
  return body ? JSON.parse(body) : {};
}

function listRestaurants() {
  return db.prepare(`
    SELECT r.*,
      (SELECT MIN(price) FROM menu_items WHERE restaurant_id = r.id) AS starting_price
    FROM restaurants r
    ORDER BY rating DESC, delivery_minutes ASC
  `).all();
}

function getMenu(restaurantId) {
  return db.prepare(`
    SELECT id, restaurant_id, name, description, price, category
    FROM menu_items
    WHERE restaurant_id = ?
    ORDER BY category, name
  `).all(restaurantId);
}

function listOrders() {
  const orders = db.prepare(`
    SELECT id, customer_name, phone, address, total, status, created_at
    FROM orders
    ORDER BY id DESC
    LIMIT 20
  `).all();

  const itemsQuery = db.prepare(`
    SELECT oi.quantity, oi.price, mi.name, r.name AS restaurant_name
    FROM order_items oi
    JOIN menu_items mi ON mi.id = oi.menu_item_id
    JOIN restaurants r ON r.id = mi.restaurant_id
    WHERE oi.order_id = ?
  `);

  return orders.map((order) => ({ ...order, items: itemsQuery.all(order.id) }));
}

function createOrder(payload) {
  const name = String(payload.customerName || '').trim();
  const phone = String(payload.phone || '').trim();
  const address = String(payload.address || '').trim();
  const items = Array.isArray(payload.items) ? payload.items : [];

  if (!name || !phone || !address || items.length === 0) {
    return { error: 'Name, phone, address, and cart items are required.' };
  }

  const menuLookup = db.prepare('SELECT id, price FROM menu_items WHERE id = ?');
  const normalizedItems = [];
  let total = 0;

  for (const item of items) {
    const menuItemId = Number(item.menuItemId);
    const quantity = Number(item.quantity);
    const menuItem = menuLookup.get(menuItemId);

    if (!menuItem || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return { error: 'Cart contains an invalid item.' };
    }

    total += menuItem.price * quantity;
    normalizedItems.push({ menuItemId, quantity, price: menuItem.price });
  }

  total = Number(total.toFixed(2));
  const insertOrder = db.prepare(`
    INSERT INTO orders (customer_name, phone, address, total)
    VALUES (?, ?, ?, ?)
  `);
  const insertOrderItem = db.prepare(`
    INSERT INTO order_items (order_id, menu_item_id, quantity, price)
    VALUES (?, ?, ?, ?)
  `);

  try {
    db.exec('BEGIN');
    const result = insertOrder.run(name, phone, address, total);
    for (const item of normalizedItems) {
      insertOrderItem.run(result.lastInsertRowid, item.menuItemId, item.quantity, item.price);
    }
    db.exec('COMMIT');
    return { orderId: result.lastInsertRowid, total, status: 'Preparing' };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

}

async function serveStatic(request, response) {
  const requestPath = new URL(request.url, `http://${request.headers.host}`).pathname;
  const safePath = normalize(requestPath === '/' ? '/index.html' : requestPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = join(publicDir, safePath);

  if (!filePath.startsWith(publicDir)) {
    json(response, 403, { error: 'Forbidden' });
    return;
  }

  try {
    const data = await readFile(filePath);
    response.writeHead(200, { 'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream' });
    response.end(data);
  } catch {
    json(response, 404, { error: 'Not found' });
  }
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host}`);

    if (request.method === 'GET' && url.pathname === '/api/restaurants') {
      json(response, 200, listRestaurants());
      return;
    }

    if (request.method === 'GET' && url.pathname.startsWith('/api/restaurants/') && url.pathname.endsWith('/menu')) {
      const restaurantId = Number(url.pathname.split('/')[3]);
      json(response, 200, getMenu(restaurantId));
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/orders') {
      json(response, 200, listOrders());
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/orders') {
      const result = createOrder(await readJson(request));
      json(response, result.error ? 400 : 201, result);
      return;
    }

    if (request.method === 'GET') {
      await serveStatic(request, response);
      return;
    }

    json(response, 405, { error: 'Method not allowed' });
  } catch (error) {
    json(response, 500, { error: error.message || 'Server error' });
  }
});

server.listen(port, () => {
  console.log(`Food delivery app running at http://127.0.0.1:${port}`);
});
