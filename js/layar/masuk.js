/* Layar masuk (hanya mode Supabase): NIK + PIN. */
(function (root) {
  'use strict';

  const { h } = root.UI;
  const Layar = (root.Layar = root.Layar || {});

  function mount(wadah, app) {
    const nik = h('input', { id: 'masuk-nik', name: 'nik', autocomplete: 'username', autocapitalize: 'characters', required: true });
    const pin = h('input', {
      id: 'masuk-pin',
      name: 'pin',
      type: 'password',
      inputmode: 'numeric',
      autocomplete: 'current-password',
      minlength: '6',
      required: true,
    });
    const pesan = h('p', { class: 'galat-bidang', role: 'alert' });
    const tombol = h('button', { type: 'submit', class: 'tombol lebar' }, 'MASUK');

    const form = h(
      'form',
      { class: 'panel-badan form-masuk', novalidate: true },
      h('div', { class: 'bidang' }, h('label', { for: 'masuk-nik' }, 'NIK'), nik),
      h('div', { class: 'bidang' }, h('label', { for: 'masuk-pin' }, 'PIN'), pin),
      pesan,
      tombol,
      h('p', { class: 'catatan' }, 'Lupa PIN? Hubungi Admin PPIC untuk mengatur ulang.'),
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      pesan.textContent = '';
      if (!nik.value.trim() || pin.value.length < 6) {
        pesan.textContent = 'Isi NIK dan PIN (minimal 6 digit).';
        (nik.value.trim() ? pin : nik).focus();
        return;
      }
      tombol.disabled = true;
      tombol.textContent = 'Memeriksa…';
      try {
        await app.masuk(nik.value, pin.value);
      } catch (err) {
        pesan.textContent = err instanceof Error ? err.message : 'Gagal masuk.';
        pin.value = '';
        pin.focus();
        tombol.disabled = false;
        tombol.textContent = 'MASUK';
      }
    });

    wadah.replaceChildren(
      h(
        'section',
        { class: 'panel panel-masuk' },
        h('header', { class: 'panel-kepala' }, h('h1', null, 'Masuk'), h('span', { class: 'panel-kanan' }, 'Papan Produksi JO')),
        form,
      ),
    );
    nik.focus();
    return null;
  }

  Layar.masuk = { judul: 'Masuk', mount };
})(window);
