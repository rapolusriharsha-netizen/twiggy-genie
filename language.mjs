const hindi = {
  मुझे: "mujhe",
  चाहिए: "chahiye",
  कुछ: "kuch",
  तीखा: "teekha",
  तीखी: "teekhi",
  कम: "kam",
  नहीं: "nahi",
  बिना: "bina",
  मूंगफली: "peanut",
  मूँगफली: "peanut",
  दूध: "dairy",
  अंडा: "egg",
  अंडे: "egg",
  शाकाहारी: "veg",
  वेज: "veg",
  जैन: "jain",
  पनीर: "paneer",
  डोसा: "dosa",
  दोसा: "dosa",
  मसाला: "masala",
  इडली: "idli",
  चिकन: "chicken",
  बिरयानी: "biryani",
  चावल: "rice",
  मीठा: "meetha",
  खाना: "khana",
  एक: "ek",
  दो: "do",
  तीन: "teen",
  चार: "chaar",
  कर: "kar",
  करो: "karo",
  ला: "la",
  हाँ: "haan",
  हां: "haan",
  रुपये: "rupaye",
  रुपए: "rupaye",
  के: "ke",
  अंदर: "andar",
  से: "se",
  मिनट: "minutes",
  में: "mein",
  तक: "tak",
  ऑर्डर: "order",
  दिखाओ: "dikhao",
  हटाओ: "hatao",
  मेरा: "mera",
  वही: "wahi",
  फिर: "phir",
  सेम: "same",
  कार्ट: "cart",
  नमस्ते: "namaste",
  कहाँ: "kahan",
  है: "hai",
  कितना: "kitna",
  बजट: "budget",
  ज़्यादा: "zyada",
  मिर्च: "mirch",
  मत: "mat",
  डालना: "daalna",
  "तीन सौ": "300",
  "पाँच सौ": "500",
};
export function parseLanguage(raw, mode, previous) {
  const base = raw
    .toLowerCase()
    .trim()
    .replace(/[०-९]/g, (x) => String("०१२३४५६७८९".indexOf(x)))
    .replace(/[।.!?]+$/g, "");
  let s = base
    .replace(/तीन सौ/g, "300")
    .replace(/पाँच सौ/g, "500")
    .replace(/[\u0900-\u097f]+/g, (x) => hindi[x] || x);
  const hi =
    mode === "hi" ||
    (mode !== "en" &&
      (/[\u0900-\u097f]|\b(mujhe|chahiye|kuch|teekha|tikha|teekhi|bina|mat|haan|nahi|kar|karo|dikhao|hatao|khana|meetha|namaste|kitna|rupaye|andar|mera|meri|yaad|kam|wahi|phir|hai|bhai|batao|lagao|lao|mangao|ke liye|dijiye)\b/.test(
        base,
      ) ||
        previous));
  s = s
    .replace(/\b(moongfali|mungfali|moongphali|peanuts?)\b/g, "peanut")
    .replace(/\b(doodh|milk|dudh)\b/g, "dairy")
    .replace(/\b(anda|ande|eggs)\b/g, "egg")
    .replace(/\b(kam (?:teekha|teekhi|tikha|mirch)|not spicy)\b/g, "mild")
    .replace(/\b(teekha|teekhi|tikha|chatpata|chatpati)\b/g, "spicy")
    .replace(/\b(meetha|mitha|mithai)\b/g, "dessert")
    .replace(/\b(khana|khaana)\b/g, "food")
    .replace(/\bbina\b/g, "without")
    .replace(
      /\b(peanut|dairy|egg|gluten|soy|shellfish|tree nut) (?:ke bina|nahi|mat (?:daalna|dalo)|se allergy)/g,
      "without $1",
    )
    .replace(
      /(?:₹\s*)?(\d+)\s*(?:rs|rupees|rupaye|rupay)?\s*(?:ke andar|se kam|tak|ke niche|ke neeche)/g,
      "under $1",
    )
    .replace(
      /\b(ek|one|two|three|teen|chaar|four|five|paanch)\b/g,
      (w) =>
        ({
          ek: 1,
          one: 1,
          two: 2,
          three: 3,
          teen: 3,
          chaar: 4,
          four: 4,
          five: 5,
          paanch: 5,
        })[w],
    )
    .replace(
      /\bdo (?=log|plate|dosa|masala|idli|paneer|chicken|biryani|vada|kar|portion|aur|gulab|rice)/g,
      "2 ",
    )
    .replace(/\b(\d+) (?:logon?|logo) ke liye\b/g, "for $1")
    .replace(/\b(?:meri|mera) (?:usual|regular)\b/g, "my usual")
    .replace(/\b(?:phir se|dobara) wahi\b/g, "same again")
    .replace(/\b(?:cart se |se )?(.+?) (?:hata do|nikal do)$/, "remove $1")
    .replace(
      /\b(?:cart mein |cart me )?(.+?) (?:daal do|dal do|jod do)$/,
      "add $1",
    )
    .replace(/\b(?:isko |ise )?(\d+) (?:kar do|karo|karna)\b/g, "make it $1")
    .replace(/\b(?:kar do|kardo|karo|chahiye|mujhe|lao|mangao|dijiye)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { s, hi };
}
export function restrictions(s) {
  const excluded = [];
  for (const a of [
    "peanut",
    "dairy",
    "egg",
    "soy",
    "gluten",
    "tree nut",
    "shellfish",
  ]) {
    if (
      new RegExp(
        "(?:without|no|avoid|allergic to|exclude|skip|hold|minus) (?:any )?(?:[a-z]+(?:,? | and | or )){0,3}" +
          a +
          "s?\\b|" +
          a +
          "s?[ -](?:free|allergy)",
      ).test(s)
    )
      excluded.push(a.replace(" ", "_"));
  }
  if (/\b(?:no|without|avoid|allergic to) nuts?\b/.test(s))
    excluded.push("peanut", "tree_nut");
  return [...new Set(excluded)];
}
