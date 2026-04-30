const state = {
  restaurants: [],
  selectedRestaurantId: null,
  menu: [],
  cart: new Map()
};

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD'
});

const elements = {
  restaurants: document.querySelector('#restaurants'),
  menu: document.querySelector('#menu'),
  menuTitle: document.querySelector('#menuTitle'),
  menuMeta: document.querySelector('#menuMeta'),
  cart: document.querySelector('#cart'),
  cartTotal: document.querySelector('#cartTotal'),
  search: document.querySelector('#search'),
  clearCart: document.querySelector('#clearCart'),
  checkoutForm: document.querySelector('#checkoutForm'),
  orders: document.querySelector('#orders'),
  refreshOrders: document.querySelector('#refreshOrders'),
  toast: document.querySelector('#toast')
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || 'Request failed.');
  }
  return payload;
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  window.setTimeout(() => elements.toast.classList.remove('show'), 2600);
}

function renderRestaurants() {
  const query = elements.search.value.trim().toLowerCase();
  const restaurants = state.restaurants.filter((restaurant) => {
    return `${restaurant.name} ${restaurant.cuisine}`.toLowerCase().includes(query);
  });

  elements.restaurants.innerHTML = restaurants.map((restaurant) => `
    <button class="restaurant-card ${restaurant.id === state.selectedRestaurantId ? 'active' : ''}" data-id="${restaurant.id}" type="button">
      <span class="restaurant-art" style="background: ${restaurant.image}"></span>
      <span>
        <strong>${restaurant.name}</strong>
        <span class="meta">${restaurant.cuisine} · ${restaurant.rating.toFixed(1)} stars</span>
        <span class="meta">${restaurant.delivery_minutes} min · ${money.format(restaurant.delivery_fee)} delivery</span>
      </span>
    </button>
  `).join('') || '<div class="empty">No restaurants found.</div>';
}

function renderMenu() {
  const restaurant = state.restaurants.find((item) => item.id === state.selectedRestaurantId);
  elements.menuTitle.textContent = restaurant ? restaurant.name : 'Menu';
  elements.menuMeta.textContent = restaurant ? `${restaurant.cuisine} · ${restaurant.delivery_minutes} min` : '';

  elements.menu.innerHTML = state.menu.map((item) => `
    <article class="menu-card">
      <div>
        <strong>${item.name}</strong>
        <p class="description">${item.description}</p>
        <p class="meta">${item.category}</p>
      </div>
      <div class="menu-actions">
        <span class="price">${money.format(item.price)}</span>
        <button data-add="${item.id}" type="button">Add</button>
      </div>
    </article>
  `).join('') || '<div class="empty">Choose a restaurant to see the menu.</div>';
}

function renderCart() {
  const cartItems = [...state.cart.values()];
  elements.cart.innerHTML = cartItems.map((entry) => `
    <div class="cart-item">
      <div>
        <strong>${entry.item.name}</strong>
        <p class="meta">${money.format(entry.item.price)} each</p>
      </div>
      <div class="quantity-controls">
        <button data-decrease="${entry.item.id}" type="button">-</button>
        <strong>${entry.quantity}</strong>
        <button data-increase="${entry.item.id}" type="button">+</button>
      </div>
    </div>
  `).join('') || '<div class="empty">Your cart is empty.</div>';

  const total = cartItems.reduce((sum, entry) => sum + entry.item.price * entry.quantity, 0);
  elements.cartTotal.textContent = money.format(total);
}

async function selectRestaurant(restaurantId) {
  state.selectedRestaurantId = restaurantId;
  state.menu = await api(`/api/restaurants/${restaurantId}/menu`);
  renderRestaurants();
  renderMenu();
}

function addToCart(menuItemId) {
  const item = state.menu.find((entry) => entry.id === menuItemId);
  if (!item) {
    return;
  }

  const entry = state.cart.get(menuItemId) || { item, quantity: 0 };
  entry.quantity += 1;
  state.cart.set(menuItemId, entry);
  renderCart();
}

function changeQuantity(menuItemId, amount) {
  const entry = state.cart.get(menuItemId);
  if (!entry) {
    return;
  }

  entry.quantity += amount;
  if (entry.quantity <= 0) {
    state.cart.delete(menuItemId);
  } else {
    state.cart.set(menuItemId, entry);
  }
  renderCart();
}

async function renderOrders() {
  const orders = await api('/api/orders');
  elements.orders.innerHTML = orders.map((order) => `
    <article class="order-card">
      <div>
        <strong>#${order.id} · ${order.customer_name}</strong>
        <p class="meta">${order.address}</p>
        <ul>
          ${order.items.map((item) => `<li>${item.quantity}x ${item.name} from ${item.restaurant_name}</li>`).join('')}
        </ul>
      </div>
      <div>
        <p class="price">${money.format(order.total)}</p>
        <p class="status">${order.status}</p>
      </div>
    </article>
  `).join('') || '<div class="empty">No orders yet.</div>';
}

async function placeOrder(event) {
  event.preventDefault();
  const items = [...state.cart.values()].map((entry) => ({
    menuItemId: entry.item.id,
    quantity: entry.quantity
  }));

  if (items.length === 0) {
    showToast('Add at least one item before checkout.');
    return;
  }

  const payload = {
    customerName: document.querySelector('#customerName').value,
    phone: document.querySelector('#phone').value,
    address: document.querySelector('#address').value,
    items
  };

  const order = await api('/api/orders', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

  state.cart.clear();
  elements.checkoutForm.reset();
  renderCart();
  await renderOrders();
  showToast(`Order #${order.orderId} placed for ${money.format(order.total)}.`);
}

elements.restaurants.addEventListener('click', (event) => {
  const card = event.target.closest('[data-id]');
  if (card) {
    selectRestaurant(Number(card.dataset.id)).catch((error) => showToast(error.message));
  }
});

elements.menu.addEventListener('click', (event) => {
  const button = event.target.closest('[data-add]');
  if (button) {
    addToCart(Number(button.dataset.add));
  }
});

elements.cart.addEventListener('click', (event) => {
  const decrease = event.target.closest('[data-decrease]');
  const increase = event.target.closest('[data-increase]');
  if (decrease) {
    changeQuantity(Number(decrease.dataset.decrease), -1);
  }
  if (increase) {
    changeQuantity(Number(increase.dataset.increase), 1);
  }
});

elements.search.addEventListener('input', renderRestaurants);
elements.clearCart.addEventListener('click', () => {
  state.cart.clear();
  renderCart();
});
elements.refreshOrders.addEventListener('click', () => renderOrders().catch((error) => showToast(error.message)));
elements.checkoutForm.addEventListener('submit', (event) => {
  placeOrder(event).catch((error) => showToast(error.message));
});

async function init() {
  state.restaurants = await api('/api/restaurants');
  renderRestaurants();
  renderCart();
  await selectRestaurant(state.restaurants[0]?.id);
  await renderOrders();
}

init().catch((error) => showToast(error.message));
