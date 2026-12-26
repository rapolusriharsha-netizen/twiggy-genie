const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  hourCycle: "h23",
});
const slots = [
  [
    5,
    "Late night",
    ["Healthy", "South Indian", "Desserts"],
    /salad|upma|idli|khichdi/i,
  ],
  [
    11,
    "Breakfast",
    ["South Indian", "Healthy", "North Indian"],
    /dosa|idli|upma|paratha/i,
  ],
  [
    15,
    "Lunch",
    ["North Indian", "Biryani", "Healthy"],
    /thali|biryani|rice|dal/i,
  ],
  [
    18,
    "Evening snacks",
    ["Street Food", "Desserts", "South Indian"],
    /chaat|vada|puri|chikki/i,
  ],
  [
    23,
    "Dinner",
    ["Biryani", "North Indian", "Chinese"],
    /biryani|paneer|noodles|rice/i,
  ],
  [
    24,
    "Late night",
    ["Healthy", "South Indian", "Desserts"],
    /salad|upma|idli|khichdi/i,
  ],
];
export function mealAt(date = new Date()) {
  const hour = Number(clock.format(date));
  const [, label, preferred, pattern] = slots.find(([until]) => hour < until);
  return {
    label,
    rank: (c) =>
      Math.max(0, preferred.length - preferred.indexOf(c)) *
      (preferred.includes(c) ? 1 : 0),
    match: (d) => Number(pattern.test(d.name)),
  };
}
