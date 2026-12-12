import INetwork from './INetwork';
import USBDataset from "../../common/model/USBDataset";
import BaseWebsocketsRouter from '../../common/routes/BaseWebsocketsRouter';
import { USBBehaviour } from './USBBehaviour';
import { USBEvent } from '../../common/model/USBEvents';
import USBConnectedDevice from '../../common/model/USBConnectedDevice';

const http = require("http");
const crypto = require("crypto");
var WebSocketServer = require('websocket').server;

// Only these browser origins may open a websocket connection. Without this check any
// website the user visits could connect to the server and read the USB device list.
// Override with a comma-separated list in ALLOWED_ORIGINS.
const ALLOWED_ORIGINS:string[] = (process.env.ALLOWED_ORIGINS || 'http://localhost:8080,http://127.0.0.1:8080')
    .split(',').map(o => o.trim()).filter(o => o.length > 0);
// The server listens on the loopback interface by default. Set HOST (e.g. 0.0.0.0) to expose it on the network.
const HOST:string = process.env.HOST || '127.0.0.1';
// Clients only ever send 4 character route hashes, so keep incoming messages small.
const MAX_MESSAGE_SIZE:number = 1024;

export default class NetworkWebsockets implements INetwork {

    server:any 
    db:USBDataset 
    instance:any;
    routes:BaseWebsocketsRouter;
    connections:{[key:string]:any};

    constructor() {
        USBDataset.CreateFromJSON(require('../db/vendors.json'), require('../db/products.json'));
        this.routes = new BaseWebsocketsRouter();
        this.connections = {};
        this.networkDecorator = this.networkDecorator.bind(this);
    }
    /**
     * this function takes a function to be wrapped, and then 
     * wrapps it in a new function that waits for the result 
     * of the original function and then sends this result to the connection.
     * @param wrappedFunction(@param connection - a specific connection ) : the function to be wrapped 
     * 
     */
    networkDecorator(wrappedFunction:Function) : Function {
        return function (connection:any) {
            const result = wrappedFunction.apply(this, arguments);
            connection.sendUTF(JSON.stringify(result));
            
        }
    }
    /**
     * 
     * @param event - USBEvent that was occoured
     * @param device - what device it regards
     * @param connections - the connections that the event should be transmitted to
     */
    eventBehaviour(event:USBEvent, device:USBConnectedDevice, connections:{[key:string]:any}) : void {
        const ret_json:string = JSON.stringify({
            event,
            data: device
        });
        const keys = Object.keys(connections);
        for(let i =0; i<keys.length; i++) {
            const conn = connections[keys[i]];
            conn.sendUTF(ret_json);
        }
    }

    /**
     * all instance creation of the websocket connection server
     */
    create(port:number) : void {
        console.log("creating server");
        this.server = http.createServer(  (request, response) => { 
            // plain HTTP requests are not served; answer them instead of leaving the socket open
            response.writeHead(404);
            response.end();
        });
        this.server.listen(port, HOST, () => { });
        this.instance = new WebSocketServer({
            httpServer: this.server,
            autoAcceptConnections: false,
            maxReceivedFrameSize: MAX_MESSAGE_SIZE,
            maxReceivedMessageSize: MAX_MESSAGE_SIZE
        });
        this.middlewares();
        this.events();
    }
    /**
     * all routes/actions logic
     */
    middlewares() : void {
        console.log("middlewares");
        this.instance.on('request', (req)=> { 
            if(!ALLOWED_ORIGINS.includes(req.origin)) {
                req.reject(403, 'Origin not allowed');
                console.log(`rejected connection from origin ${req.origin}`);
                return;
            }
            const connection = req.accept(null, req.origin);
            connection.connection_key = crypto.randomUUID();
            this.connections[connection.connection_key] = connection;
            connection.on('message', (message) => { 
                console.log("message recieved");
                for(let i = 0; i<this.routes.getRoutes().length; i++) {
                    const route = this.routes.routes[i];
                    if(message.utf8Data == route.route) {
                        this.networkDecorator(USBBehaviour[route.route_name])(connection);
                    }
                }
                
            });
            connection.on("close", (reason:any) => {
                delete this.connections[connection.connection_key];
            });
        });
    }
    /**
     * a function that adds event listeners
     */
    events() : void {
        USBBehaviour.addEventListener(USBEvent.ATTACH, this.eventBehaviour, this.connections);
        USBBehaviour.addEventListener(USBEvent.DETACH, this.eventBehaviour, this.connections);       
    }
}
