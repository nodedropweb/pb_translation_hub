// Gespeicherte Farbvariante vor dem ersten Rendern setzen → kein Aufblitzen der Standardfarben
try {
	var p = localStorage.getItem('pb-palette');
	if (p) document.documentElement.dataset.palette = p;
} catch (e) {}
