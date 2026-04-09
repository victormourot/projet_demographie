// 1. Activation du plugin pour les pourcentages sur le graphique
Chart.register(ChartDataLabels);

// 2. Initialisation de la carte
const map = L.map('map', {
    center: [46.5, 2.3], 
    zoom: 5.4, 
    minZoom: 4,
    maxBounds: [[41.0, -5.5], [51.5, 10.0]],
    maxBoundsViscosity: 1.0
});

// Vue Satellite Ultra HD (Esri World Imagery)
L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP',
    maxZoom: 19 // Permet de zoomer très près
}).addTo(map);

// Variables de contrôle
let currentLayer = null;
let navigationHistory = [];
let ageChartInstance = null;
let csvData = { regions: [], departements: [], epci: [], communes: [] };
window.currentPop = null; 

const levelDescriptions = {
    regions: { 
        title: "Niveau : Régions", 
        text: "La région est une collectivité territoriale décentralisée, dotée de la personnalité morale et de l'autonomie financière. Fortement renforcée par la loi NOTRe de 2015, elle détient une compétence exclusive et stratégique en matière de développement économique, d'aménagement du territoire (via le SRADDET), de gestion des transports ferroviaires (TER) et interurbains, ainsi que de la formation professionnelle et des lycées. Sur le plan de ses aboutissants, la région est l'échelon macro-économique chargé d'assurer la compétitivité du territoire, de piloter la transition écologique à grande échelle et de gérer les fonds européens, garantissant ainsi la cohérence territoriale face aux enjeux mondiaux." 
    },
    departements: { 
        title: "Niveau : Départements", 
        text: "Le département, collectivité territoriale historique issue de la Révolution française (1789), constitue l'échelon majeur de la solidarité humaine et territoriale. Juridiquement régi par le Code général des collectivités territoriales, ses compétences obligatoires se concentrent sur l'action sociale (versement du RSA, allocation pour l'autonomie, aide à l'enfance), la gestion des collèges, l'entretien du réseau routier départemental et la sécurité civile (SDIS). L'implication de cet échelon est cruciale : il agit comme le filet de sécurité de la République, assurant la cohésion de la société et compensant les fractures territoriales entre les zones urbaines et rurales d'un même bassin." 
    },
    epci: { 
        title: "Niveau : EPCI", 
        text: "L'Établissement Public de Coopération Intercommunale (EPCI) est une structure administrative (Métropole, Communauté d'agglomération ou de communes) régie par le principe de spécialité et d'exclusivité. Les EPCI se voient transférer des prérogatives lourdes que les communes ne peuvent plus assumer seules : développement économique, aménagement de l'espace (PLUi), gestion de l'eau, de l'assainissement, des déchets et des transports urbains. L'aboutissant juridique et politique de l'intercommunalité est de pallier l'émiettement communal (la France comptant près de 35 000 communes), de mutualiser les finances publiques et de porter des projets structurants à l'échelle du véritable « bassin de vie » des habitants." 
    },
    communes: { 
        title: "Niveau : Communes", 
        text: "La commune est la cellule de base de l'organisation territoriale et de la démocratie locale en France. Personne morale de droit public, le maire y possède une double casquette juridique : il est à la fois l'exécutif de la collectivité (gestion du budget, urbanisme, écoles primaires, police municipale) et le représentant de l'État (état civil, élections). En termes d'aboutissants, la commune incarne le service public de proximité absolue et le premier lien de confiance avec le citoyen, bien que ses contraintes budgétaires l'obligent de plus en plus à s'intégrer au sein des EPCI. (Cliquez sur la carte pour ouvrir la fiche Wikipédia de la commune)." 
    }
};

// --- FONCTIONS OUTILS ---

async function fetchCSV(url) {
    const response = await fetch(url);
    const text = await response.text();
    const lines = text.trim().split(/\r?\n/);
    const headers = lines[0].split(';'); 
    return lines.slice(1).map(line => {
        const values = line.split(';');
        let obj = {};
        headers.forEach((h, i) => obj[h.trim()] = values[i] ? values[i].trim() : null);
        return obj;
    });
}

function normalizeName(str) {
    return str ? str.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[-\s']/g, "_").replace(/[^a-z0-9_]/g, "") : "";
}

function cleanCode(code) {
    return String(code).replace(/^0+/, '');
}

function formatName(name) {
    if (!name) return "Inconnu";
    return name.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
}

// --- LOGIQUE DES VOISINS (FILTRÉS LOCALEMENT) ---

function getNeighbors(currentCode, currentName, localList) {
    const cleanCurrentCode = cleanCode(currentCode);
    const index = localList.findIndex(item => item.code === cleanCurrentCode);
    
    if (index === -1) return [];

    let result = [];
    if (index > 0) result.push({ ...localList[index - 1], isCurrent: false });
    result.push({ ...localList[index], name: currentName, isCurrent: true });
    if (index < localList.length - 1) result.push({ ...localList[index + 1], isCurrent: false });

    return result;
}

// --- MISE À JOUR DES GRAPHIQUES ---

function updateChart(title, labels, dataArr, showChart, level, featureCode, localList, parentName) {
    const canvas = document.getElementById('ageChart');
    const chartTitle = document.getElementById('chart-title');
    const chartSection = document.getElementById('chart-section');
    const popDisplay = document.getElementById('pop-count');
    
    if (popDisplay) {
        popDisplay.innerText = window.currentPop ? parseInt(window.currentPop).toLocaleString('fr-FR') + " habitants" : "";
    }

    if (ageChartInstance) { ageChartInstance.destroy(); }
    const oldMsg = document.getElementById('wiki-info-msg');
    if (oldMsg) oldMsg.remove();

    if (level === 'epci' || level === 'communes') {
        canvas.style.display = 'block';
        
        if (level === 'epci') {
            chartTitle.innerText = "EPCI de taille voisine au sein du département";
        } else {
            chartTitle.innerText = "Communes de taille voisine au sein de l'EPCI";
        }

        const neighbors = getNeighbors(featureCode, title, localList);
        
        if (neighbors.length > 0) {
            const ctx = canvas.getContext('2d');
            ageChartInstance = new Chart(ctx, {
                type: 'bar',
                data: {
                    labels: neighbors.map(n => n.name.length > 25 ? n.name.substring(0, 23) + '...' : n.name),
                    datasets: [{
                        data: neighbors.map(n => n.pop),
                        backgroundColor: neighbors.map(n => n.isCurrent ? '#d35400' : '#FF9F43'), 
                        borderRadius: 4
                    }]
                },
                options: {
                    indexAxis: 'y', 
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        datalabels: {
                            color: '#fff', font: { weight: 'bold', size: 10 },
                            anchor: 'end', align: 'start',
                            formatter: (value) => parseInt(value).toLocaleString('fr-FR')
                        }
                    },
                    scales: {
                        x: { display: false },
                        y: { ticks: { font: { size: 11 }, color: '#333' }, grid: { display: false } }
                    }
                }
            });
        } else {
            canvas.style.display = 'none'; 
        }

        if (level === 'communes') {
            const msg = document.createElement('div');
            msg.id = 'wiki-info-msg';
            msg.innerHTML = `
                <div style="margin-top: 15px; padding: 12px; background-color: #fef5e7; border-left: 5px solid #e67e22; border-radius: 6px; color: #d35400;">
                    <p style="margin: 0; font-weight: bold;">💡 Wikipédia</p>
                    <p style="margin: 5px 0 0 0; font-size: 0.9em;">Cliquez sur la carte pour ouvrir la fiche de <b>${title}</b>.</p>
                </div>
            `;
            chartSection.appendChild(msg);
        }
        return;
    }

    if (!showChart) {
        chartTitle.innerText = title;
        canvas.style.display = 'none';
        return;
    }

    canvas.style.display = 'block';
    chartTitle.innerText = title;

    const total = dataArr.reduce((a, b) => parseFloat(a || 0) + parseFloat(b || 0), 0);
    const percentages = dataArr.map(val => ((parseFloat(val || 0) / total) * 100).toFixed(1));

    const ctx = canvas.getContext('2d');
    ageChartInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: percentages,
                backgroundColor: ['#FF9F43', '#FF6B6B', '#48DBFB', '#1DD1A1', '#FECA57'],
                borderWidth: 2, borderColor: '#ffffff'
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 10 } } },
                datalabels: {
                    color: '#fff', font: { weight: 'bold', size: 11 },
                    formatter: (value) => value + "%",
                    display: (context) => context.dataset.data[context.dataIndex] > 5
                }
            }
        }
    });
}

// --- CONFIGURATION DES COUCHES ---

const config = {
    regions: { 
        geo: 'regions-50m.geojson', next: 'departements',
        getChart: (f) => {
            const row = csvData.regions.find(r => r.join_nom_region === normalizeName(f.properties.nom));
            window.currentPop = row ? row.total : null; 
            return row ? { labels: ['0-19 ans', '20-39 ans', '40-59 ans', '60-74 ans', '75+ ans'], data: [row['0_a_19_ans'], row['20_a_39_ans'], row['40_a_59_ans'], row['60_a_74_ans'], row['75_ans_et_plus']], show: true } : null;
        }
    },
    departements: { 
        geo: 'departements-50m.geojson', next: 'epci',
        getChart: (f) => {
            const row = csvData.departements.find(d => cleanCode(d.join_code_departement) === cleanCode(f.properties.code));
            window.currentPop = row ? row.nb_pop_dep : null;
            return row ? { labels: ['0-19 ans', '20-39 ans', '40-59 ans', '60-74 ans', '75+ ans'], data: [row['0_a_19_ans'], row['20_a_39_ans'], row['40_a_59_ans'], row['60_a_74_ans'], row['75_ans_et_plus']], show: true } : null;
        }
    },
    epci: { 
        geo: 'epci-50m.geojson', next: 'communes', 
        getChart: (f) => {
            const row = csvData.epci.find(e => cleanCode(e.n_siren) === cleanCode(f.properties.code));
            window.currentPop = row ? row.population_totale : null;
            return { show: false }; 
        }
    },
    communes: { 
        geo: 'communes-100m.geojson', next: null, 
        getChart: (f) => {
            const row = csvData.communes.find(c => cleanCode(c.join_code_commune) === cleanCode(f.properties.code));
            window.currentPop = row ? row.nb_pop_com : null;
            return { show: false }; 
        }
    }
};

// --- LOGIQUE DE LA CARTE ---

async function init() {
    try {
        const [reg, dep, epci, com] = await Promise.all([
            fetchCSV('regions_clean.csv'), fetchCSV('departements_clean.csv'),
            fetchCSV('epci_clean.csv'), fetchCSV('communes_clean.csv')
        ]);
        csvData.regions = reg; csvData.departements = dep; csvData.epci = epci; csvData.communes = com;
        loadLayer('regions');
    } catch (e) { console.error("Erreur d'initialisation :", e); }
}

async function loadLayer(level, parentId = null, parentName = 'France') {
    const oldMsg = document.getElementById('wiki-info-msg');
    if (oldMsg) oldMsg.remove();
    if (ageChartInstance) { ageChartInstance.destroy(); ageChartInstance = null; }
    
    document.getElementById('chart-title').innerText = "Survolez une zone";
    document.getElementById('ageChart').style.display = 'none';
    if(document.getElementById('pop-count')) document.getElementById('pop-count').innerText = ""; 

    try {
        document.getElementById('desc-title').innerText = levelDescriptions[level].title;
        document.getElementById('desc-text').innerText = levelDescriptions[level].text;

        const data = await fetch(config[level].geo).then(r => r.json());
        if (currentLayer) map.removeLayer(currentLayer);

        let features = data.features;
        
        if (!parentId && level === 'regions') {
            features = features.filter(f => !['01','02','03','04','06'].includes(String(f.properties.code)));
        }
        if (parentId) {
            if (level === 'departements') features = features.filter(f => String(f.properties.region) === String(parentId));
            else if (level === 'epci') {
                const normDep = normalizeName(parentName);
                const validSiren = new Set(csvData.epci.filter(e => e.join_nom_departement === normDep || e.departement === normDep).map(e => String(e.n_siren)));
                features = features.filter(f => validSiren.has(String(f.properties.code)));
            }
            else if (level === 'communes') features = features.filter(f => String(f.properties.epci) === String(parentId));
        }

        let localList = [];
        if (level === 'epci' || level === 'communes') {
            localList = features.map(f => {
                const code = cleanCode(f.properties.code);
                let pop = 0; let name = f.properties.nom; 
                if (level === 'epci') {
                    const row = csvData.epci.find(e => cleanCode(e.n_siren) === code);
                    if (row && row.population_totale) pop = parseInt(row.population_totale, 10);
                } else if (level === 'communes') {
                    const row = csvData.communes.find(c => cleanCode(c.join_code_commune) === code);
                    if (row && row.nb_pop_com) pop = parseInt(row.nb_pop_com, 10);
                }
                return { code, pop, name };
            }).filter(item => item.pop > 0);
            
            localList.sort((a, b) => a.pop - b.pop);
        }

        currentLayer = L.geoJSON(features, {
            style: { color: "white", weight: 1.5, fillColor: "#e67e22", fillOpacity: 0.5 },
            onEachFeature: (feature, layer) => {
                layer.on('mouseover', () => {
                    layer.setStyle({ fillOpacity: 0.8, fillColor: '#d35400' });
                    const c = config[level].getChart(feature);
                    updateChart(feature.properties.nom, c ? c.labels : [], c ? c.data : [], c ? c.show : false, level, feature.properties.code, localList, parentName);
                });
                layer.on('mouseout', () => {
                    layer.setStyle({ fillOpacity: 0.5, fillColor: '#e67e22' });
                });
                layer.on('click', (e) => {
                    L.DomEvent.stopPropagation(e);
                    if (config[level].next) {
                        navigationHistory.push({ level, parentId, parentName });
                        updateBreadcrumb(feature.properties.nom);
                        loadLayer(config[level].next, feature.properties.code, feature.properties.nom);
                    } else {
                        const wikiName = (feature.properties.nom || '').replace(/ /g, '_');
                        window.open(`https://fr.wikipedia.org/wiki/${wikiName}`, '_blank');
                    }
                });
                layer.bindTooltip(`<b>${feature.properties.nom}</b>`, { sticky: true });
            }
        }).addTo(map);

        if (parentId) map.fitBounds(currentLayer.getBounds(), { padding: [30, 30] });
        else map.setView([46.5, 2.3], 5.4);

    } catch (error) { console.error("Erreur de chargement :", error); }
}

function updateBreadcrumb(name) {
    document.getElementById('breadcrumb').innerText += ` > ${name}`;
    document.getElementById('back-btn').style.display = 'block';
}

document.getElementById('back-btn').addEventListener('click', () => {
    const prev = navigationHistory.pop();
    if (prev) {
        let b = document.getElementById('breadcrumb');
        let parts = b.innerText.split(' > ');
        parts.pop();
        b.innerText = parts.join(' > ');
        loadLayer(prev.level, prev.parentId, prev.parentName);
        if (navigationHistory.length === 0) {
            document.getElementById('back-btn').style.display = 'none';
            b.innerText = "France Métropolitaine";
        }
    }
});

// --- NOUVEAU MOTEUR DE RECHERCHE GLOBALE ---
function setupGlobalSearch() {
    const searchBar = document.getElementById('search-bar');
    const searchResults = document.getElementById('search-results');
    if (!searchBar || !searchResults) return;

    let currentMatches = [];

    // Fonction déclenchée quand on clique sur un résultat ou qu'on fait Entrée
    async function jumpToLocation(match) {
        searchBar.value = 'Chargement de la zone...';
        searchResults.style.display = 'none';

        try {
            // 1. Chercher le polygone exact dans les fichiers géographiques
            const response = await fetch(config[match.level].geo);
            const data = await response.json();
            
            let feature;
            if (match.level === 'regions') {
                feature = data.features.find(f => normalizeName(f.properties.nom) === match.code);
            } else {
                feature = data.features.find(f => cleanCode(f.properties.code) === match.code);
            }

            if (!feature) {
                searchBar.value = 'Zone introuvable sur la carte';
                setTimeout(() => searchBar.value = '', 2000);
                return;
            }

            // 2. Trouver le parent pour l'afficher sur la carte
            let parentId = null;
            let parentName = 'France';
            
            if (match.level === 'communes') {
                parentId = feature.properties.epci;
                parentName = 'EPCI'; 
            } else if (match.level === 'epci') {
                const epciRow = csvData.epci.find(e => cleanCode(e.n_siren) === match.code);
                parentName = epciRow ? (epciRow.join_nom_departement || epciRow.departement) : '';
                parentId = 'DEP'; 
            } else if (match.level === 'departements') {
                parentId = feature.properties.region;
                parentName = 'Région';
            }

            // 3. Mettre à jour la navigation pour pouvoir faire "Retour" et revenir à la France
            navigationHistory = [{ level: 'regions', parentId: null, parentName: 'France' }];
            const cleanName = match.name.split(' (')[0];
            document.getElementById('breadcrumb').innerText = "France Métropolitaine > Recherche : " + cleanName;
            document.getElementById('back-btn').style.display = 'block';

            // 4. Charger et filtrer la couche sur la carte
            await loadLayer(match.level, parentId, parentName);

            // 5. Centrer, zoomer et ouvrir la commune ciblée
            let targetLayer = null;
            currentLayer.eachLayer(l => {
                const lCode = match.level === 'regions' ? normalizeName(l.feature.properties.nom) : cleanCode(l.feature.properties.code);
                if (lCode === match.code) targetLayer = l;
            });

            if (targetLayer) {
                map.fitBounds(targetLayer.getBounds(), { padding: [30, 30], maxZoom: 10 });
                targetLayer.fire('mouseover');
                if (targetLayer.bindTooltip) {
                    map.openTooltip(targetLayer.feature.properties.nom, targetLayer.getBounds().getCenter(), { className: 'leaflet-tooltip' });
                }
            }
            
            searchBar.value = '';
            searchBar.blur(); // Enlève le clavier
        } catch (e) {
            console.error(e);
            searchBar.value = 'Erreur lors du chargement';
            setTimeout(() => searchBar.value = '', 2000);
        }
    }

    // A chaque lettre tapée
    searchBar.addEventListener('input', (e) => {
        const term = normalizeName(e.target.value);
        searchResults.innerHTML = '';
        currentMatches = [];

        if (!term || term.length < 2) { // Attend qu'on tape au moins 2 lettres
            searchResults.style.display = 'none';
            return;
        }

        let allMatches = [];

        // Recherche rapide dans toute la mémoire CSV (Instantané !)
        csvData.regions.forEach(r => {
            let n = formatName(r.join_nom_region);
            if (n && normalizeName(n).includes(term)) allMatches.push({ name: n + ' (Région)', code: normalizeName(n), level: 'regions' });
        });
        csvData.departements.forEach(d => {
            let n = formatName(d.nom_departement || d.join_nom_departement || d.join_code_departement);
            if (n && normalizeName(n).includes(term)) allMatches.push({ name: n + ' (Département)', code: cleanCode(d.join_code_departement), level: 'departements' });
        });
        csvData.epci.forEach(e => {
            let n = formatName(e.join_nom_commune || e.commune_siege);
            if (n && normalizeName(n).includes(term)) allMatches.push({ name: n + ' (EPCI)', code: cleanCode(e.n_siren), level: 'epci' });
        });
        csvData.communes.forEach(c => {
            let n = formatName(c.nom_com || c.join_nom_commune);
            if (n && normalizeName(n).includes(term)) allMatches.push({ name: n + ' (Commune)', code: cleanCode(c.join_code_commune), level: 'communes' });
        });

        // Met les mots exacts en premier (ex: Si je tape "Paris", ça met la ville Paris avant "Paris-l'Hôpital")
        allMatches.sort((a, b) => {
            let aExact = normalizeName(a.name).startsWith(term) ? -1 : 1;
            let bExact = normalizeName(b.name).startsWith(term) ? -1 : 1;
            return aExact - bExact;
        });

        // On prend les 8 meilleurs résultats
        currentMatches = allMatches.slice(0, 8);

        if (currentMatches.length > 0) {
            searchResults.style.display = 'block';
            currentMatches.forEach(match => {
                const div = document.createElement('div');
                div.className = 'search-item';
                div.innerHTML = `<b>${match.name.split(' (')[0]}</b> <i style="color:#e67e22; font-size:0.85em;">(${match.name.split(' (')[1]}</i>`;
                
                div.onclick = () => jumpToLocation(match);
                searchResults.appendChild(div);
            });
        } else {
            searchResults.style.display = 'block';
            const div = document.createElement('div');
            div.className = 'search-item';
            div.style.color = '#888';
            div.innerText = "Aucune zone trouvée en France.";
            searchResults.appendChild(div);
        }
    });

    // Écouter la touche ENTRÉE du clavier
    searchBar.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (currentMatches.length > 0) {
                jumpToLocation(currentMatches[0]);
            }
        }
    });

    // Cacher le menu si on clique ailleurs sur la page
    document.addEventListener('click', (e) => {
        if (!e.target.closest('#search-container')) {
            searchResults.style.display = 'none';
        }
    });
}

setupGlobalSearch();
init();