const units = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const tens = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const digits = units.slice(1, 10).join("|");
const small = `(?:${tens.join("|")})(?:[ -](?:${digits}))?|(?:${units.slice(1).join("|")})`;
const hundreds = `(?:a|${digits}) hundred(?: (?:and )?(?:${small}))?`;
const belowThousand = `(?:${hundreds}|${small})`;
const words = new RegExp(
  `\\b(?:(?:a|${belowThousand}) thousand(?: (?:and )?${belowThousand})?|${belowThousand})\\b`,
  "gi",
);

function wordAmount(phrase: string) {
  let total = 0;
  let group = 0;
  for (const word of phrase.toLowerCase().split(/[ -]/)) {
    if (word === "and") continue;
    if (word === "thousand") {
      total += group * 1000;
      group = 0;
    } else if (word === "hundred") {
      group *= 100;
    } else if (word === "a") {
      group++;
    } else {
      const unit = units.indexOf(word);
      group += unit >= 0 ? unit : (tens.indexOf(word) + 2) * 10;
    }
  }
  return total + group;
}

export function namesBetAmount(message: string, amount: number) {
  for (const [candidate] of message.matchAll(/(?<![\w$.,+-])\$?\d+(?:[,.]\d+)*(?!\w)/g)) {
    if (/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(candidate) && Number(candidate.replace(/[$,]/g, "")) === amount) return true;
  }
  for (const [phrase] of message.matchAll(words)) {
    if (wordAmount(phrase) === amount) return true;
  }
  return false;
}
