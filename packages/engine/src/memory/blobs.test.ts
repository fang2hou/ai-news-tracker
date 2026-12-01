import { blobStoreContract } from "../testing/blob-store-contract.ts";
import { memoryBlobs } from "./blobs.ts";

blobStoreContract("memoryBlobs", memoryBlobs);
