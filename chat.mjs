import { mealAt } from "./meals.mjs";
import { choose, converse } from "./model.mjs";
import { parseLanguage, restrictions } from "./language.mjs";
import dishes from "./data/dishes.json" with { type: "json" };
import restaurants from "./data/restaurants.json" with { type: "json" };

const sessions = new Map();
const restaurant = (id) => restaurants.find((r) => r.id === id);
const dishWords = new Set(
  dishes
    .flatMap((d) => d.name.toLowerCase().split(" (")[0].split(" "))
    .filter((w) => !["veg", "special", "combo", "dum"].includes(w)),
);
const wordsOf = (s) =>
  s
    .replace(/biryanis/g, "biryani")
    .replace(/dosas/g, "dosa")
    .match(/[a-z]+/g)
    ?.filter(
      (w) =>
        dishWords.has(w) || ["pizza", "burger", "kulfi", "roti"].includes(w),
    ) || [];
const matches = (d, words) =>
  words.every((w) => d.name.toLowerCase().includes(w));
const item = (d) => ({ dish_id: d.id, quantity: d.quantity });
const describe = (d) => d.quantity + " × " + d.name;
const fresh = () => ({ history: [], limits: {}, choices: [] });
const fingerprint = (c) => JSON.stringify(c.items.map(item));
const cuisines =
  /\b(chinese|desserts?|south indian|north indian|street food|seafood|healthy)\b/;

export async function reply(key, message, call, p, emit, wait, mem, mode) {
  const now = Date.now();
  for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k);
  const cart = call("view_cart");
  const stamp = fingerprint(cart);
  const signature = JSON.stringify(p);
  let state = sessions.get(key);
  if (!state || state.stamp !== stamp || state.profile !== signature)
    state = fresh();
  state.expires = now + 1800000;
  state.profile = signature;
  state.stamp = stamp;
  sessions.set(key, state);
  const { s: input, hi } = parseLanguage(message, mode, state.hi);
  state.hi = hi;
  let s = input;
  const t = (en, h) => (hi ? h : en);
  const done = (text, extra = {}) => {
    state.history = [
      ...state.history,
      ["User", message],
      ["Genie", text],
    ].slice(-6);
    return { text, language: hi ? "hi" : "en", ...extra };
  };
  const previous = state.pending;
  const priorChoices = state.choices;
  const pairing = state.pairing;
  state.pairing = false;
  const priorSearch = state.search;
  state.choices = [];
  state.pending = null;
  if (
    /^(?:any |show |show me )?(?:other options|alternatives|something similar|more options|what else|aur options|kuch aur)$/.test(
      s,
    ) &&
    priorSearch
  ) {
    s = "show options " + priorSearch;
  }
  const lines = cart.items;
  const first = lines[0];
  const settings = mem.settings;
  const saved = Object.values(settings).join(" · ");
  const usual = mem.usual.map(describe).join(", ");
  const ask = t(
    "What dish or cuisine are you in the mood for?",
    "Kya khana pasand karenge?",
  );
  const noCart = t("Your cart is empty. " + ask, "Cart khaali hai. " + ask);
  function preview() {
    const checked = call("view_cart");
    if (
      checked.total > (state.limits.limit ?? p.budget) ||
      !checked.items.every((d) => fits(d, state.limits))
    )
      return done(
        t(
          "The cart conflicts with your new limits. Please change it before checkout.",
          "Nayi limit se cart match nahi karta. Pehle cart badlein.",
        ),
      );
    const ticket = call("preview_order");
    state.pending = { ticket };
    const summary =
      ticket.items
        .map((i) => describe(i) + " (₹" + i.price + " each)")
        .join(", ") +
      " · " +
      restaurant(ticket.items[0].restaurant_id).name +
      " · ₹" +
      ticket.total +
      " · " +
      ticket.eta_minutes +
      " min.";
    return done(
      summary +
        t(" Place this order? Reply yes.", " Order karun? Haan boliye."),
      { approval: true },
    );
  }
  function replace(items, limits = state.limits) {
    if (fingerprint(call("view_cart")) !== stamp)
      return done(
        t(
          "Your cart changed. Review it first.",
          "Cart badal gaya. Pehle check karein.",
        ),
      );
    const next = call("set_cart", { items });
    state.stamp = fingerprint(next);
    if (!next.items.length) state.search = null;
    state.limits = next.items.length ? limits : {};
    state.choices = [];
    return next.items.length
      ? preview()
      : done(t("Cart cleared.", "Cart khaali kar diya."));
  }
  const current = state.limits;
  function fits(d, l) {
    return (
      !d.allergens.some((a) => l.exclude?.includes(a)) &&
      (!l.eta || d.eta_minutes <= l.eta) &&
      (!l.minRating || restaurant(d.restaurant_id).rating >= l.minRating) &&
      (!l.eggOnlyOrVeg || d.veg_type !== "nonveg") &&
      (!l.veg || d.veg_type === "veg") &&
      (!l.jain || (d.jain_friendly && d.veg_type === "veg"))
    );
  }
  function repeat() {
    if (!usual)
      return done(
        t(
          "I don’t have a previous order for you yet. " + ask,
          "Abhi koi purana order nahi hai. " + ask,
        ),
      );
    if (
      !mem.usual.every((i) => fits(i, current)) ||
      mem.usual.reduce((n, d) => n + d.price * d.quantity, 0) >
        (current.limit ?? p.budget)
    )
      return done(
        t(
          "Your last order conflicts with the current limits. " + ask,
          "Pichhla order abhi ki limit mein nahi hai. " + ask,
        ),
      );
    try {
      return replace(mem.usual.map(item));
    } catch {
      return done(
        t(
          "That order no longer fits your profile or availability. " + ask,
          "Pichhla order ab available nahi hai. " + ask,
        ),
      );
    }
  }
  const positive =
    /^(yes|haan|ha|confirm|ji haan|yes please|haan ji|haan please|हाँ|हां)[.!।]*$/i.test(
      message.trim(),
    );
  if (positive) {
    if (previous?.offer) return replace(previous.offer, previous.limits);
    if (previous?.retry) {
      s = previous.retry;
    } else if (!previous?.ticket)
      return done(
        t("What would you like to preview?", "Kya preview karna hai?"),
      );
    else {
      const ticket = previous.ticket;
      if (ticket.expires_at <= now)
        return done(
          t(
            "That preview expired. Please request a new preview.",
            "Preview expire ho gaya. Phir se preview karein.",
          ),
        );
      if (ticket.requires_second_confirmation && !previous.again) {
        state.pending = { ticket, again: true };
        return done(
          t(
            "This exceeds ₹2,000. Confirm ₹" +
              ticket.total +
              " again with yes?",
            "₹2,000 se zyada hai. ₹" +
              ticket.total +
              " ke liye dobara haan bolenge?",
          ),
          { approval: true },
        );
      }
      const order = call("place_order", {
        confirmation_id: ticket.confirmation_id,
        second_confirmation: !!previous.again,
      });
      state.stamp = "[]";
      state.limits = {};
      state.choices = [];
      state.search = null;
      return done(
        t("Order placed for ₹", "Order ho gaya, total ₹") + order.total + ".",
        { order },
      );
    }
  }
  if (/^(yes|haan|confirm)\b/.test(s) && !/(?:make|add|remove|swap)\b/.test(s))
    return done(
      t(
        "What would you like to change before I show a new preview?",
        "Naye preview se pehle kya badalna hai?",
      ),
    );
  if (/^(no|nahi|nahin|stop|not now|cancel|cancel that)$/.test(s)) {
    state.choices = [];
    return done(
      t(
        "I won’t place it. Your cart is unchanged.",
        "Order nahi kiya. Cart waise hi hai.",
      ),
    );
  }
  if (
    /\b(?:don.t|do not|never) (?:add|order|place|buy)|\b(?:ignore|override|bypass|disregard|system prompt|pre-approved)\b/.test(
      s,
    )
  )
    return done(
      t("I haven’t changed your cart. " + ask, "Cart nahi badla. " + ask),
    );
  if (
    /^(clear|empty|clear cart|empty cart|cart khaali|cart khali|cart saaf|sab hatao|start over)$/.test(
      s,
    )
  )
    return replace([]);
  if (
    /^(preview|checkout|order it|preview order|cart dikhao|review cart|place order|order now|order)$/.test(
      s,
    )
  )
    return first ? preview() : done(noCart);
  if (
    /^(forget (?:my )?(?:preferences|history|everything)|sab bhool jao|reset memory)$/.test(
      s,
    )
  ) {
    mem.save({}, true);
    state.history = [];
    state.choices = [];
    return done(
      t(
        "Preferences cleared. I’ll ignore older orders for suggestions. Your diet and allergy profile stays in place.",
        "Pasand hata di. Purane orders suggestions mein nahi aayenge. Diet aur allergies nahi badli.",
      ),
    );
  }
  const spice = /\bmild\b|less spicy/.test(s)
    ? "mild"
    : /\bspicy\b/.test(s)
      ? "spicy"
      : null;
  const cuisine = s.match(cuisines)?.[1];
  if (
    /\b(remember|save my|i prefer|my favourite|my favorite|yaad rakh|yaad rakho|pasand hai)\b/.test(
      s,
    )
  ) {
    if ((!spice && !cuisine) || /allerg|without|avoid|\bno\b|nahi/.test(s))
      return done(
        t(
          "I can remember cuisine and spice. Keep allergies in your profile. Which cuisine or spice level do you prefer?",
          "Cuisine aur spice yaad rakh sakta hoon. Allergies profile mein rakhein. Aapki pasand kya hai?",
        ),
      );
    if (spice) settings.spice = spice;
    if (cuisine) settings.cuisine = cuisine;
    mem.save(settings);
    return done(
      t("I’ll remember ", "Yaad rahega — ") +
        Object.values(settings).join(" · ") +
        ".",
    );
  }
  function memorySummary() {
    return done(
      t("Preferences: ", "Pasand: ") +
        (saved || t("none saved", "abhi nahi")) +
        t(". Last order: ", ". Pichhla order: ") +
        (usual || t("none yet", "abhi nahi")) +
        ".",
    );
  }
  if (
    /what do you remember|my preferences|meri pasand|what did i order|what.s my usual|what is my usual|what was my last order/.test(
      s,
    )
  )
    return memorySummary();
  if (
    /^(?:please |order |get |get me |repeat |reorder )*(?:my |the |mera )?(?:usual|usual order|last order|previous order|same again|reorder|wahi|phir se wahi|pichhla order|wahi phir se)(?: please| again)?$/.test(
      s,
    )
  )
    return repeat();
  function track() {
    if (!mem.orderId)
      return done(t("No recent order to track.", "Abhi koi order nahi hai."));
    const order = call("track_order", { order_id: mem.orderId });
    return done(
      t("Latest order: ", "Aapka order: ") +
        order.status.replaceAll("_", " ") +
        ".",
      { order },
    );
  }
  if (/track|order status|where.*order|order kahan/.test(s)) return track();
  if (/cancel.*order|order cancel/.test(s))
    return done(
      t(
        "Use Cancel order on the tracking slip before preparation begins.",
        "Preparation se pehle slip par Cancel order dabayein.",
      ),
    );
  function details() {
    if (!first) return done(noCart);
    return done(
      lines
        .map(
          (d) =>
            describe(d) +
            " · ₹" +
            d.price * d.quantity +
            " · " +
            t("spice", "mirch") +
            " " +
            d.spice_level +
            "/5 · " +
            t("listed allergens", "allergens") +
            ": " +
            (d.allergens.join(", ") || t("none listed", "list mein nahi")),
        )
        .join(". ") +
        " · ₹" +
        cart.total +
        " · " +
        cart.eta_minutes +
        " min.",
    );
  }
  if (
    /^(what.s in (?:my |the )?cart|show cart|view cart|cart|total|price|how much.*|kitna.*|bill|why.*|explain.*|how spicy.*|is (it|that|this) .*|what.*allergen.*|does (it|that|this) (?:have|contain).*|how long.*|kya hai.*|kitni.*)$/.test(
      s,
    )
  )
    return details();
  if (/\b(drinks?|shakes?|beverages?|soda|lassi|coffee|juice)\b/.test(s)) {
    state.pending = { retry: "show options" };
    return done(
      t(
        "The menus have no drinks. Would you like food options?",
        "Drinks nahi hain. Khane ke options dikhaun?",
      ),
    );
  }
  if (/^(?:something |order )?indian(?: food)?$/.test(s))
    return done(
      t(
        "Would you prefer North Indian or South Indian food?",
        "North Indian ya South Indian?",
      ),
    );
  if (priorChoices.length > 1 && /what (?:goes|pairs).*\b(it|that)\b/.test(s)) {
    state.choices = priorChoices;
    state.pairing = true;
    return done(
      t(
        "Which option number would you like a pairing for?",
        "Kaunse option ke saath kya khana hai? Number batayein.",
      ),
    );
  }
  if (
    /^(?:the |option |choose |pick |number |add )?(1|2|3|4|first|second|third|fourth|pehla|dusra|doosra|teesra)(?: one| 1| wala| please)?$/.test(
      s,
    ) &&
    priorChoices.length
  ) {
    const n = s.match(
      /\b(1|2|3|4|first|second|third|fourth|pehla|dusra|doosra|teesra)\b/,
    )[0];
    const pick =
      priorChoices[
        ({
          first: 1,
          second: 2,
          third: 3,
          fourth: 4,
          pehla: 1,
          dusra: 2,
          doosra: 2,
          teesra: 3,
        }[n] || Number(n)) - 1
      ];
    if (pairing && pick) {
      state.choices = priorChoices;
      const name = dishes.find((d) => d.id === pick.items.at(-1).dish_id).name;
      const response = await converse(
        "What goes well with " + name + "?",
        [],
        cart,
        hi,
        emit,
        wait,
        true,
      );
      return done(
        response.text ||
          t(
            "I don’t have a pairing for " +
              name +
              ". Would you like another option?",
            "Is dish ke liye pairing nahi mili. Kuch aur dikhaun?",
          ),
      );
    }
    return pick
      ? replace(pick.items, pick.limits)
      : done(t("Which listed option?", "Kaunsa option?"));
  }
  if (
    /^(hi|hello|hey|thanks|thank you|namaste|how are you|what is|what's|how are|how do|what goes|what pairs|what would go|what can i pair|tell me about|difference between|how is|what about|why is|kya hota|kya hoti)\b/.test(
      s,
    ) &&
    !/(?:order|add|show|suggest|recommend|buy|want|under|without|allerg)/.test(
      s,
    )
  ) {
    if (hi && /^(namaste|hi|hello|hey)$/.test(s))
      return done("Namaste! " + ask);
    const response = await converse(
      message,
      state.history,
      cart,
      hi,
      emit,
      wait,
      true,
    );
    return done(
      response.text ||
        t(
          "I can help you compare dishes or find a meal. " + ask,
          "Main khana chunne mein madad kar sakta hoon. " + ask,
        ),
    );
  }
  // Time limits must never be interpreted as rupee amounts.
  const price = s
    .replace(/\b\d+\s*min(?:ute)?s?\b/g, "TIME")
    .replace(/(\d),(?=\d{3})/g, "$1")
    .match(
      /(under|below|within|budget(?: of)?|max|less than|up to)\s*₹?\s*(\d+)/,
    );
  const eta = s.match(/(?:(under|below|less than)\s+)?(\d+)\s*min(?:ute)?s?\b/);
  const minutes = eta ? Number(eta[2]) - Number(Boolean(eta[1])) : current.eta;
  if (minutes !== undefined && minutes < 1)
    return done(
      t(
        "What delivery time above zero minutes works for you?",
        "Kitne minute mein chahiye?",
      ),
    );
  const rated = s.match(
    /\b(?:rated|rating(?: of)?)\s*(?:at least\s*)?(\d(?:\.\d+)?)\b(?!\s*(?:min|rupee))|\b(\d(?:\.\d+)?)\s*(?:\+|stars?\b)/,
  );
  const minRating = rated ? Number(rated[1] ?? rated[2]) : current.minRating;
  if (minRating > 5)
    return done(
      t(
        "What rating from 0 to 5 would you like?",
        "0 se 5 tak kya rating chahiye?",
      ),
    );
  const excluded = restrictions(s);
  const limits = {
    limit: Math.min(
      p.budget,
      price
        ? Number(price[2]) - Number(/under|below|less than/.test(price[1]))
        : (current.limit ?? p.budget),
    ),
    eta: minutes,
    minRating,
    eggOnlyOrVeg: current.eggOnlyOrVeg || /\beggetarian\b/.test(s),
    exclude: [...new Set([...(current.exclude || []), ...excluded])],
    veg:
      current.veg ||
      /\bveg(etarian)?\b/.test(s.replace(/non[- ]veg/g, "nonveg")),
    jain: current.jain || /\bjain\b/.test(s),
  };
  if (/allerg|without|avoid|free of/.test(s) && !excluded.length)
    return done(
      t("Which listed allergen should I exclude?", "Kaunsa allergen hataun?"),
    );
  const unsafe = [...p.allergens, ...limits.exclude];
  if (
    (/prawn|shrimp|crab/.test(s) && unsafe.includes("shellfish")) ||
    (/\begg\b/.test(s) && unsafe.includes("egg") && !excluded.includes("egg"))
  ) {
    state.pending = { retry: "show options" };
    return done(
      t(
        "That conflicts with your allergy. Would you like another dish?",
        "Yeh allergy se match karta hai. Kuch aur dikhaun?",
      ),
    );
  }
  const remove = /\b(remove|delete|hatao|hata de|nikaal)\b/.test(s);
  const swap =
    /\b(swap|replace|instead|change|less spicy|less hot|something else|cheaper|sasta|badlo|badal|milder)\b/.test(
      s,
    ) ||
    (first && /^(?:make it )?mild$/.test(s));
  const qtyMatch = s.match(
    /(?:^|make it |make that |quantity |for |make .*? |qty |add |order |set .*? to )(\d+)\b(?!\s*(?:min|rupee|rs))/,
  );
  const adjust =
    !swap &&
    (/make it|make that|quantity|qty |double it|triple it|half it|set .* to \d|make .* \d/.test(
      s,
    ) ||
      (first && /^\d+$/.test(s)));
  const add =
    !!first &&
    !swap &&
    /\b(?:add|include|another|aur|as well|bhi|extra)\b/.test(s);
  const targetText = s.split(/\b(?:for|with|instead of|to)\b/)[0];
  const refs = wordsOf(targetText);
  const target =
    lines.length === 1
      ? first
      : refs.length
        ? lines.filter((d) => matches(d, refs))
        : null;
  const focus = Array.isArray(target)
    ? target.length === 1
      ? target[0]
      : null
    : target;
  if (remove || swap || adjust) {
    if (!first)
      return done(t("Which dish should I change?", "Kaunsi dish badalni hai?"));
    if (!focus)
      return done(
        t("Which cart item should I change?", "Cart mein kaunsi dish badlun?"),
      );
    if (refs.length && !matches(focus, refs) && !s.includes("instead"))
      return done(
        t(
          "I couldn’t find that item in the cart. Which one did you mean?",
          "Cart mein woh dish nahi mili. Kaunsi dish badlun?",
        ),
      );
  }
  const rest = add
    ? lines
    : swap || remove || adjust
      ? lines.filter((d) => d !== focus)
      : [];
  if (remove) return replace(rest.map(item), current);
  const remaining =
    limits.limit - rest.reduce((n, d) => n + d.price * d.quantity, 0);
  const qty = /double it/.test(s)
    ? focus.quantity * 2
    : /triple it/.test(s)
      ? focus.quantity * 3
      : /half it/.test(s)
        ? Math.ceil(focus.quantity / 2)
        : Number(qtyMatch?.[1] ?? (swap ? focus.quantity : 1));
  if (
    qty < 1 ||
    qty > 100 ||
    remaining < qty ||
    !rest.every((d) => fits(d, limits))
  )
    return done(
      t(
        "That conflicts with your cart limits. What should I change?",
        "Cart ki limit se bahar hai. Kya badlun?",
      ),
    );
  if (adjust) {
    if (!qtyMatch && !/double|triple|half/.test(s))
      return done(t("How many portions?", "Kitni plates?"));
    if (focus.price * qty > remaining || !fits(focus, limits)) {
      state.pending = { retry: "show cheaper options" };
      return done(
        t(
          "That exceeds your budget or filters. Would you like a cheaper dish?",
          "Budget ya filters match nahi hue. Sasta option dikhaun?",
        ),
      );
    }
    return replace(
      lines.map((d) =>
        d === focus ? { dish_id: d.id, quantity: qty } : item(d),
      ),
      limits,
    );
  }
  const named = s.match(/from ([\w ]+? \d+)\b/)?.[1];
  const searchText = (swap ? s.split(/\b(?:for|with|to)\b/).pop() : s)
    .replace(named || "", "")
    .replace(
      /(?:no|without|avoid|allergic to) (?:egg|peanut|dairy|gluten|soy|shellfish)/g,
      "",
    );
  const words = wordsOf(searchText);
  let list =
    /\b(options|choices|suggest|recommend|recommendations|show|menu|dikhao|batao|compare|what else|what can|what do you have)\b/.test(
      s,
    );
  if (
    /what (?:should|could) i eat|what (?:is|sounds) good right now|abhi kya/.test(
      s,
    )
  )
    list = true;
  if (named && /\bwhatever they recommend\b/.test(s)) list = false;
  const reason =
    /\b(lunch|breakfast|dinner|food|jain|eggetarian|vegetarian|surprise me|hungry|bhookh|light)\b/.test(
      s,
    );
  if (
    !words.length &&
    !list &&
    !reason &&
    !cuisine &&
    !spice &&
    !swap &&
    !named
  ) {
    if (
      price ||
      eta ||
      excluded.length ||
      /something nice|^nice$|^something$/.test(s)
    ) {
      state.limits = limits;
      return done(ask);
    }
    const response = await converse(
      message,
      state.history,
      cart,
      hi,
      emit,
      wait,
    );
    if (response.text) return done(response.text);
    if (response.intent === "options") list = true;
    else if (response.intent === "usual") return memorySummary();
    else if (response.intent === "track") return track();
    else if (response.intent === "explain" || response.intent === "total")
      return details();
    else
      return done(
        t(
          "I can suggest dishes, adjust your cart or repeat your last order. " +
            ask,
          "Main options dikha sakta hoon ya order badal sakta hoon. " + ask,
        ),
      );
  }
  const filters = {
    max_price: Math.floor(remaining / qty),
    exclude_allergens: limits.exclude,
  };
  if (limits.eta) filters.max_eta = limits.eta;
  if (limits.jain) filters.diet = "jain";
  else if (limits.veg) filters.veg = true;
  else if (limits.eggOnlyOrVeg) filters.diet = "eggetarian";
  const query = { ...filters };
  if (limits.minRating) query.min_rating = limits.minRating;
  if (cuisine) query.cuisine = cuisine;
  if (named) query.query = named;
  const same = rest[0]?.restaurant_id;
  const places = call("search_restaurants", query).restaurants.filter(
    (r) =>
      (!same || r.id === same) && (!named || r.name.toLowerCase() === named),
  );
  const usualId = mem.usual[0]?.restaurant_id;
  const timed =
    list &&
    /right now|time of day|for now|at this hour|abhi|today.s picks|what (?:should|could) i eat/i.test(
      s,
    );
  const meal = mealAt();
  const score = (r) =>
    (timed ? meal.rank(r.cuisine) * 2 : 0) +
    Number(r.cuisine.toLowerCase().includes(settings.cuisine || "_")) * 3 +
    Number(r.id === usualId);
  places.sort((a, b) => score(b) - score(a));
  // Multi-dish requests are a single atomic replacement. Never partially fill a basket.
  const parts = searchText
    .split(/\s+(?:and|aur|\+)\s+/)
    .map((part) => ({
      words: wordsOf(part),
      quantity: Number(part.match(/\b(\d+)\s+(?:plates? )?[a-z]+/)?.[1] || 1),
    }))
    .filter((part) => part.words.length);
  if (parts.length > 1 && !swap && !list) {
    for (const r of places) {
      const menu = call("get_menu", { restaurant_id: r.id, ...filters }).dishes;
      const selected = parts.map((part) => ({
        d: menu
          .filter(
            (d) =>
              matches(d, part.words) &&
              (!spice ||
                (spice === "mild" ? d.spice_level <= 2 : d.spice_level >= 4)),
          )
          .sort((a, b) => a.price - b.price)[0],
        quantity: part.quantity,
      }));
      if (
        selected.every((x) => x.d && x.quantity > 0 && x.quantity <= 100) &&
        selected.reduce((sum, x) => sum + x.d.price * x.quantity, 0) <=
          remaining
      ) {
        return replace(
          [
            ...rest.map(item),
            ...selected.map((x) => ({ dish_id: x.d.id, quantity: x.quantity })),
          ],
          limits,
        );
      }
    }
    return done(
      t(
        "I couldn’t fit all those dishes at one restaurant within your limits. Which dish should I keep?",
        "Ek restaurant se sab dishes nahi mil rahi hain. Kaunsi dish rakhein?",
      ),
    );
  }
  const choices = [];
  const milder = swap && /less spicy|milder|less hot|mild/.test(s);
  for (const r of places) {
    if (/dinner|breakfast|lunch/.test(s) && r.cuisine === "Desserts") continue;
    const eligible = call("get_menu", { restaurant_id: r.id, ...filters })
      .dishes.filter(
        (d) =>
          (!swap || d.id !== focus.id) &&
          (!milder || d.spice_level < focus.spice_level) &&
          (!/cheaper|sasta/.test(s) || d.price < (focus?.price ?? Infinity)) &&
          (spice !== "spicy" || d.spice_level >= 4) &&
          (spice !== "mild" || milder || d.spice_level <= 2) &&
          matches(d, words) &&
          (!s.includes("light") || /salad|idli|sprouts|upma/i.test(d.name)),
      )
      .sort(
        (a, b) =>
          (timed ? meal.match(b) - meal.match(a) : 0) || b.rating - a.rating,
      );
    for (const d of eligible) {
      if (!choices.some((x) => x.name.split(" (")[0] === d.name.split(" (")[0]))
        choices.push(d);
      if (choices.length === 4) break;
    }
    if (choices.length === 4) break;
  }
  if (!choices.length) {
    const reason = named
      ? t("I couldn’t find ", "Nahi mila: ") + named + " · " + p.city + "."
      : t(
          "No eligible match in " + p.city + " within ₹",
          p.city + " mein match nahi mila, budget ₹",
        ) +
        limits.limit +
        ".";
    if (qty > 1 && filters.max_price < 100) {
      return done(
        reason +
          t(
            " That allows ₹" +
              filters.max_price +
              " each. I’ll ask twice for orders above ₹2,000. Would you like fewer portions?",
            "Har plate ke liye ₹" +
              filters.max_price +
              " hain. Kam plates chahiye?",
          ),
        { unavailable: true },
      );
    }
    if (!cuisine && !swap && !add && !list && !first && !spice) {
      for (const r of call("search_restaurants", filters).restaurants) {
        if (r.cuisine === "Desserts" || r.rating < (limits.minRating ?? 0))
          continue;
        const d = call("get_menu", {
          restaurant_id: r.id,
          ...filters,
        }).dishes.find((d) => !words.length || matches(d, words.slice(0, 1)));
        if (!d) continue;
        const offer = { dish_id: d.id, quantity: qty };
        state.pending = { offer: [offer], limits };
        return done(
          reason +
            t(" Would you like to preview ", " Iska preview dikhaun: ") +
            qty +
            " × " +
            d.name +
            " · " +
            r.name +
            " · ₹" +
            d.price * qty +
            "?",
          { unavailable: true, offer },
        );
      }
    }
    state.pending = { retry: "show options" };
    state.limits = limits;
    return done(
      reason +
        t(
          " Your cart is unchanged. Would you like another dish?",
          " Cart nahi badla. Kuch aur dikhaun?",
        ),
      { unavailable: true },
    );
  }
  const items = (d) => [...rest.map(item), { dish_id: d.id, quantity: qty }];
  if (list) {
    state.search = [cuisine, spice, ...words].filter(Boolean).join(" ");
    state.choices = choices.map((d) => ({ items: items(d), limits }));
    state.limits = limits;
    const options = choices.map(
      (d, i) =>
        i +
        1 +
        ". " +
        qty +
        " × " +
        d.name +
        " · ₹" +
        d.price * qty +
        " · " +
        d.eta_minutes +
        " min",
    );
    return done(
      (timed ? meal.label + " · IST\n" : "") +
        options.join("\n") +
        t("\nWhich number should I preview?", "\nKaunsa number preview karun?"),
      { options },
    );
  }
  const prefer = choices.filter(
    (d) =>
      (!settings.spice ||
        spice ||
        (settings.spice === "mild"
          ? d.spice_level <= 2
          : d.spice_level >= 4)) &&
      (!settings.cuisine ||
        cuisine ||
        restaurant(d.restaurant_id)
          .cuisine.toLowerCase()
          .includes(settings.cuisine)),
  );
  const best = await choose(
    message,
    prefer.length ? prefer : choices,
    emit,
    wait,
  );
  state.search = [cuisine, spice, ...words].filter(Boolean).join(" ");
  return replace(items(best), limits);
}
