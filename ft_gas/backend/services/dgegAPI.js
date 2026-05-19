class DGEGApiService {
    static baseURL = 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb';

    static async fetchResultado(endpoint) {
        const response = await fetch(`${this.baseURL}/${endpoint}`);
        const data = await response.json();
        return data.resultado;
    }
    
    static async getBrands() {
        return this.fetchResultado('GetMarcas');
    }
    
    static async getFuelTypes() {
        return this.fetchResultado('GetTiposCombustiveis');
    }

    static async getDistricts() {
        return this.fetchResultado('GetDistritos');
    }

/*    static async getMunicipios() {
        const response = await fetch(`${this.baseURL}/GetMunicipios`);
        const data = await response.json();
        return data.resultado;
    }*/

    static async getStationTypes() {
        return this.fetchResultado('GetTiposPostos');
    }

    static async getStationsWithPrices() {
        return this.fetchResultado('PesquisarPostos');
    }

    static async getStationsWithPricesPage(page = 1) {
        return this.fetchResultado(`PesquisarPostos?pagina=${page}`);
    }
}

module.exports = DGEGApiService;