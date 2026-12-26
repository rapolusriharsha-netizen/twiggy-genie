// Only an exact affirmative turn can consume a preview made by chat.
import { choose } from "./model.mjs";
const pending = new Map();
export async function reply(uid, message, call, profile, emit, waitForModel) {
  const s = message.toLowerCase().trim();
  const last = pending.get(uid);
  pending.delete(uid);
  const cart = call("view_cart");
  const first = cart.items[0];
  if (/\b(drinks?|shakes?|beverages?|soda|lassi|coffee|juice)\b/.test(s))
    return {
      text: "The current menus don’t list drinks. Would you like to see food options instead?",
    };
  if (/^(?:something |order )?indian(?: food)?$/.test(s))
    return { text: "Would you prefer North Indian or South Indian food?" };
  if (last?.offer && /^(yes|try it|haan|preview alternative)[.!]?$/.test(s)) {
    call("set_cart", { items: [last.offer] });
    return preview();
  }
  if (/^(yes|haan|ha|confirm)[.!]?$/.test(s)) {
    if (!last) return { text: "What would you like to preview?" };
    if (last.requires_second_confirmation && !last.again) {
      pending.set(uid, { ...last, again: true });
      return {
        text:
          "This exceeds ₹2,000. Confirm ₹" + cart.total + " again with yes?",
      };
    }
    const order = call("place_order", {
      confirmation_id: last.confirmation_id,
      second_confirmation: !!last.again,
    });
    return { text: "Order placed for ₹" + order.total + ".", order };
  }
  if (/^(no|nahi|stop)$/.test(s))
    return { text: "Ordering paused. Your cart is saved." };
  if (/^(clear|empty)( cart)?$/.test(s)) {
    call("set_cart", { items: [] });
    return { text: "Cart cleared." };
  }
  function preview(constraints = last?.constraints) {
    const t = call("preview_order");
    pending.set(uid, { ...t, constraints });
    return {
      text:
        t.items
          .map((i) => i.quantity + " × " + i.name + " (₹" + i.price + " each)")
          .join(", ") +
        " · ₹" +
        t.total +
        " · " +
        t.eta_minutes +
        " min. Place this order? Reply yes.",
    };
  }
  if (/^(preview|checkout|order it)$/.test(s)) return preview();
  const edit = /make it|kar do|swap|replace|less spicy|kam teekha/.test(s);
  if (edit && !first) return { text: "Which dish should I change?" };
  if (edit && cart.items.length > 1)
    return { text: "Which cart item should I change?" };
  const qty = Number(
    s.match(/(?:make it |order |for |^)(\d+)\b/)?.[1] ||
      (/\b(two|do)\b/.test(s) ? 2 : edit ? first.quantity : 1),
  );
  if (edit && !/swap|replace|less spicy|kam teekha/.test(s)) {
    if (first.price * qty > (last?.constraints?.limit ?? profile.budget))
      return {
        text: "That quantity exceeds your requested budget. Would you like a cheaper option?",
      };
    call("set_cart", { items: [{ dish_id: first.id, quantity: qty }] });
    return preview();
  }
  if (
    (/prawn|shrimp/.test(s) && profile.allergens.includes("shellfish")) ||
    (/\begg\b/.test(s) && profile.allergens.includes("egg"))
  )
    return {
      text: "That conflicts with your allergy. Would you like a safe alternative?",
    };
  const price = s.match(/(under|below|within|budget|max)\s*₹?(\d+)/);
  const limit = Math.min(
    profile.budget,
    price
      ? Number(price[2]) - Number(/under|below/.test(price[1]))
      : edit
        ? (last?.constraints?.limit ?? Infinity)
        : Infinity,
  );
  const eta = s.match(/(\d+)\s*min/);
  const excluded = [];
  for (const x of [
    "dairy",
    "egg",
    "peanut",
    "gluten",
    "soy",
    "shellfish",
    "tree nut",
  ]) {
    if (
      new RegExp(
        "(no |without |allergic to |avoid )" + x + "|" + x + "[ -]free",
      ).test(s)
    )
      excluded.push(x.replace(" ", "_"));
  }
  const inherited = edit ? last?.constraints?.options : {};
  const filters = {
    ...inherited,
    max_price: Math.floor(limit / qty),
    exclude_allergens: [
      ...new Set([...excluded, ...(inherited?.exclude_allergens || [])]),
    ],
  };
  if (filters.max_price < 1 || qty < 1)
    return { text: "Please check your quantity and budget." };
  if (eta) filters.max_eta = Number(eta[1]);
  if (/jain/.test(s)) filters.diet = "jain";
  else if (/\bveg(etarian)?\b/.test(s)) filters.veg = true;
  if (/chinese|dessert|south indian|north indian|street food|seafood/.test(s))
    filters.cuisine = s.match(
      /chinese|dessert|south indian|north indian|street food|seafood/,
    )[0];
  const named = s.match(/from ([\w ]+? \d+)\b/)?.[1];
  if (named) filters.query = named;
  const mild = /less spicy|mild|kam teekha/.test(s);
  const spicy = !mild && /spicy|teekha|tikha/.test(s);
  const words = (
    (edit ? s.split(" for ").pop() : s.replace(named || "", "")).match(
      /\b(chicken|paneer|biryanis?|prawn|curry|egg|fried|rice|dosa|idli|pizza|noodles|salad|burger|mutton|tikka|vada|chaat|dal|roti|thali|sambar|upma|roll|bowl|kulfi|jamun)\b/g,
    ) || []
  ).map((w) => w.replace("biryanis", "biryani"));
  if (
    !edit &&
    !words.length &&
    !filters.cuisine &&
    !named &&
    !spicy &&
    !mild &&
    !/lunch|dinner|breakfast|food|jain|vegetarian/.test(s)
  )
    return { text: "What dish or cuisine are you in the mood for?" };
  const { restaurants } = call("search_restaurants", filters);
  const { query, cuisine, ...options } = filters;
  const candidates = [];
  for (const r of restaurants) {
    if (/dinner|lunch|breakfast/.test(s) && r.cuisine === "Desserts") continue;
    const { dishes } = call("get_menu", { restaurant_id: r.id, ...options });
    const eligible = dishes
      .filter(
        (d) =>
          (!edit || d.id !== first.id) &&
          (!mild || d.spice_level < (first?.spice_level ?? 3)) &&
          (!spicy || d.spice_level >= 4) &&
          words.every((w) => d.name.toLowerCase().includes(w)) &&
          (!s.includes("light") || /salad|idli|sprouts|upma/i.test(d.name)),
      )
      .sort((a, b) => b.rating - a.rating);
    for (const item of eligible) {
      if (
        !candidates.some(
          (d) => d.name.split(" (")[0] === item.name.split(" (")[0],
        )
      )
        candidates.push(item);
      if (candidates.length >= 4) break;
    }
    if (candidates.length >= 4) break;
  }
  if (!candidates.length) {
    const reason = named
      ? "I couldn’t find " +
        named +
        " among eligible restaurants in " +
        profile.city +
        "."
      : "No eligible match in " + profile.city + " within ₹" + limit + ".";
    const relaxed = { ...options };
    if (qty > 1 && filters.max_price < 100) {
      return {
        unavailable: true,
        text:
          reason +
          " For " +
          qty +
          " portions that allows ₹" +
          filters.max_price +
          " each. I’ll ask twice for orders above ₹2,000. Would you like fewer portions?",
      };
    }
    if (cuisine || edit)
      return {
        unavailable: true,
        text: reason + " Your cart is unchanged. Would you like another dish?",
      };
    const places = call("search_restaurants", relaxed).restaurants;
    for (const r of places) {
      if (r.cuisine === "Desserts") continue;
      const alt = call("get_menu", { restaurant_id: r.id, ...relaxed })
        .dishes.filter(
          (d) =>
            (!words.length || d.name.toLowerCase().includes(words[0])) &&
            (!spicy || d.spice_level >= 4) &&
            (!mild || d.spice_level <= 2),
        )
        .sort((a, b) => b.rating - a.rating)[0];
      if (!alt) continue;
      const offer = { dish_id: alt.id, quantity: qty };
      pending.set(uid, { offer, constraints: { limit, options } });
      return {
        unavailable: true,
        offer,
        text:
          reason +
          " Would you like to preview " +
          qty +
          " × " +
          alt.name +
          " from " +
          r.name +
          " for ₹" +
          qty * alt.price +
          " instead?",
      };
    }
    return {
      unavailable: true,
      text: reason + " Would you like another dish?",
    };
  }
  const best = await choose(message, candidates, emit, waitForModel);
  if (JSON.stringify(call("view_cart")) !== JSON.stringify(cart))
    return { text: "Your cart changed. Please review it before continuing." };
  call("set_cart", { items: [{ dish_id: best.id, quantity: qty }] });
  return preview({ limit, options });
}
