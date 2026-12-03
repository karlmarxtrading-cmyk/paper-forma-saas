'use strict';

const dialog = document.querySelector('#image-dialog');
const enlarged = document.querySelector('#dialog-image');
let opener;
if (dialog && typeof dialog.showModal === 'function') {
    document.querySelectorAll('[data-open-image]').forEach(link => {
        link.addEventListener('click', event => {
            if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            opener = link;
            enlarged.src = link.href;
            enlarged.alt = link.querySelector('img').alt;
            dialog.showModal();
        });
    });
    dialog.addEventListener('close', () => {
        enlarged.removeAttribute('src');
        opener?.focus();
    });
}

const showPoster = video => {
    video.poster = video.dataset.poster;
};
const posters = document.querySelectorAll('video[data-poster]');
if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
        entries.filter(entry => entry.isIntersecting).forEach(entry => {
            showPoster(entry.target);
            observer.unobserve(entry.target);
        });
    }, {rootMargin: '300px'});
    posters.forEach(video => observer.observe(video));
} else {
    posters.forEach(showPoster);
}

document.querySelectorAll('[data-open-details]').forEach(link => {
    link.addEventListener('click', () => {
        const details = document.getElementById(link.dataset.openDetails);
        if (details) details.open = true;
    });
});
