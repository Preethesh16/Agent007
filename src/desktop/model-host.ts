import { connectNativeHost } from './native-messaging';

connectNativeHost(() => { /* Node exits after the input stream and queued responses close. */ });
