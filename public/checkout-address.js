const streetTypes = /(?:^|\s)(?:улица|ул|проспект|просп|пр[-–]т|переулок|пер|проезд|площадь|пл|шоссе|бульвар|б[-–]р|набережная|наб|тупик|туп|микрорайон|мкр)(?=\s|$)/gu;
const normalize = value => value.normalize('NFC').toLowerCase().replaceAll('ё', 'е');
const streetKey = value => normalize(value)
  .replace(/^\s*(?:г\.?\s+)?новосибирск(?=[,\s]|$)/u, '')
  .replace(/[.,]/g, ' ')
  .replace(streetTypes, ' ')
  .trim()
  .replace(/\s+/g, ' ');
const houseKey = value => normalize(value).replace(/[.\s]/g, '').replace(/корпус|корп/g, 'к').replace(/строение|стр/g, 'с');
const maxOptions = 8;
let addresses;

function loadAddresses() {
  addresses ??= fetch('/miniapp/novosibirsk-addresses.json').then(response => {
    if (!response.ok) throw new Error('Address data is unavailable.');
    return response.json();
  }).then(rows => rows.map(([street, houses]) => ({ street, key:streetKey(street), houses }))).catch(error => {
    addresses = undefined;
    throw error;
  });
  return addresses;
}

function addressOptions(streets, value) {
  const match = /^(.*?)(?:,\s*|\s+)(?:(?:д\.?|дом)\s*)?(\d+[\p{L}\d/-]*(?:\s*(?:корпус|корп\.?|к\.?|строение|стр\.?|с\.?)\s*\d+[\p{L}\d/-]*)?)\s*$/iu.exec(value);
  const query = streetKey(match?.[1] ?? value);
  if (query.length < 2) return [];
  const words = query.split(' ');
  const matches = streets.filter(({key}) => {
    const parts = key.split(' ');
    return words.every(word => parts.some(part => part.startsWith(word)));
  }).sort((a,b) => Number(b.key===query) - Number(a.key===query) || Number(b.key.startsWith(query)) - Number(a.key.startsWith(query)));
  const house = match ? houseKey(match[2]) : '';
  if (!house && matches[0]?.key !== query) {
    return matches.slice(0,maxOptions).map(({street}) => ({label:street, isStreet:true}));
  }
  const exact = [], partial = [];
  for (const {street,houses,key} of matches) {
    if (!house && key!==query) break;
    for (const number of houses) {
      const current = houseKey(number);
      if (!current.startsWith(house)) continue;
      const option = {label:street+', '+number};
      if (current===house) exact.push(option);
      else if (partial.length<maxOptions) partial.push(option);
      if ((!house && partial.length===maxOptions) || exact.length===maxOptions) break;
    }
  }
  return [...exact,...partial].slice(0,maxOptions);
}

export function mountCheckoutAddress(input) {
  const list = document.getElementById('checkout-address-options');
  const status = document.getElementById('checkout-address-status');
  let matches = [], active = -1, version = 0, selected = '';

  function close() {
    version++;
    active = -1;
    matches = [];
    list.hidden = true;
    status.textContent = '';
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
  }

  async function search() {
    close();
    const value = input.value.trim();
    if (streetKey(value).length < 2 || (selected && (value===selected || value.startsWith(selected+',') || value.startsWith(selected+' ')))) return;
    const generation = version;
    const current = () => generation===version && input.isConnected && !input.matches(':disabled') && document.activeElement===input;
    try {
      const streets = await loadAddresses();
      if (!current()) return;
      matches = addressOptions(streets,value);
      status.textContent = matches.length ? '' : 'Адрес не найден. Можно ввести его вручную.';
      list.replaceChildren(...matches.map(({label,isStreet}, index) => {
        const option = document.createElement('li');
        option.id = 'checkout-address-option-'+index;
        option.setAttribute('role','option');
        option.dataset.index = index;
        option.setAttribute('aria-selected','false');
        option.textContent = label;
        if (isStreet) {
          const hint = document.createElement('small');
          hint.textContent = 'Выбрать дом';
          option.append(hint);
        }
        return option;
      }));
      list.hidden = !matches.length;
      input.setAttribute('aria-expanded',String(Boolean(matches.length)));
    } catch {
      if (current()) status.textContent = 'Подсказки недоступны. Можно ввести адрес вручную.';
    }
  }

  function choose(index) {
    const match = matches[index];
    if (!match) return;
    selected = match.isStreet ? '' : match.label;
    input.value = match.isStreet ? match.label+', ' : match.label;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.setSelectionRange(input.value.length,input.value.length);
  }

  if (document.activeElement===input) void search();
  input.addEventListener('focus',search);
  input.addEventListener('input',search);
  input.addEventListener('blur',close);
  list.addEventListener('mousedown',event => {
    if (event.target.closest('[data-index]')) event.preventDefault();
  });
  list.addEventListener('click',event => {
    const option = event.target.closest('[data-index]');
    if (option) choose(Number(option.dataset.index));
  });
  input.addEventListener('keydown',event => {
    if (list.hidden || !['ArrowUp','ArrowDown','Enter','Escape'].includes(event.key)) return;
    if (event.key==='Enter' && active<0) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key==='Escape') return close();
    if (event.key==='Enter') return choose(active);
    active = event.key==='ArrowDown' ? Math.min(active+1,matches.length-1) : active<=0 ? matches.length-1 : active-1;
    for (const [index, option] of [...list.children].entries()) option.setAttribute('aria-selected',String(index===active));
    const option = list.children[active];
    input.setAttribute('aria-activedescendant',option.id);
    option.scrollIntoView({block:'nearest',inline:'nearest'});
  });
}
