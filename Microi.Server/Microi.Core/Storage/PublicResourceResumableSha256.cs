using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;
namespace Microi.net
{
    // SHA-256 continuation for signed native receipts. This is raw SHA-256, not a hash of chunk hashes.
    // State is only trusted after the enclosing native receipt signature/CAS has been verified.
    internal sealed class PublicResourceResumableSha256
    {
        private static readonly uint[] K={0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
        private readonly uint[] schedule=new uint[64];
        private uint[] h={0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
        private byte[] tail=new byte[64]; private int buffered; internal long Bytes {get;private set;}
        internal PublicResourceResumableSha256(JObject saved=null)
        {
            if(saved==null)return;
            try {
                if(saved.Value<string>("Algorithm")!="SHA256/1")throw new Exception();
                Bytes=saved.Value<long>("Bytes"); var words=saved.Value<string>("Words");var rest=Convert.FromBase64String(saved.Value<string>("Tail")??"");
                if(Bytes<0||Bytes>4L*1024*1024*1024||words?.Length!=64||rest.Length>=64||Bytes%64!=rest.Length)throw new Exception();
                h=Enumerable.Range(0,8).Select(i=>uint.Parse(words.Substring(i*8,8),NumberStyles.HexNumber,CultureInfo.InvariantCulture)).ToArray();
                Array.Copy(rest,tail,rest.Length);buffered=rest.Length;
            }catch{throw new InvalidOperationException("LargeTransferShaStateInvalid");}
        }
        internal JObject Save()=>new JObject{["Algorithm"]="SHA256/1",["Bytes"]=Bytes,["Words"]=string.Concat(h.Select(x=>x.ToString("x8",CultureInfo.InvariantCulture))),["Tail"]=Convert.ToBase64String(tail,0,buffered)};
        internal void Append(byte[] data,int count)
        {
            if(data==null||count<0||count>data.Length||Bytes+count>4L*1024*1024*1024)throw new InvalidOperationException("LargeTransferShaLengthInvalid");
            Bytes+=count;int offset=0;
            if(buffered>0){int n=Math.Min(64-buffered,count);Array.Copy(data,0,tail,buffered,n);buffered+=n;offset+=n;if(buffered==64){Block(tail,0);buffered=0;}}
            while(offset+64<=count){Block(data,offset);offset+=64;}
            if(offset<count){buffered=count-offset;Array.Copy(data,offset,tail,0,buffered);}
        }
        internal string Finish()
        {
            var copy=new PublicResourceResumableSha256(Save());var block=new byte[128];Array.Copy(copy.tail,block,copy.buffered);block[copy.buffered]=0x80;
            int size=copy.buffered<56?64:128;ulong bits=(ulong)Bytes*8;for(int i=0;i<8;i++)block[size-1-i]=(byte)(bits>>(8*i));
            copy.Block(block,0);if(size==128)copy.Block(block,64);return string.Concat(copy.h.Select(x=>x.ToString("x8",CultureInfo.InvariantCulture)));
        }
        private static uint R(uint x,int n)=>(x>>n)|(x<<(32-n));
        private void Block(byte[] b,int offset)
        {
            unchecked{var w=schedule;for(int i=0;i<16;i++){int p=offset+i*4;w[i]=((uint)b[p]<<24)|((uint)b[p+1]<<16)|((uint)b[p+2]<<8)|b[p+3];}
                for(int i=16;i<64;i++)w[i]=w[i-16]+(R(w[i-15],7)^R(w[i-15],18)^(w[i-15]>>3))+w[i-7]+(R(w[i-2],17)^R(w[i-2],19)^(w[i-2]>>10));
                uint a=h[0],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7],bb=h[1];
                for(int i=0;i<64;i++){uint t1=hh+(R(e,6)^R(e,11)^R(e,25))+((e&f)^((~e)&g))+K[i]+w[i];uint t2=(R(a,2)^R(a,13)^R(a,22))+((a&bb)^(a&c)^(bb&c));hh=g;g=f;f=e;e=d+t1;d=c;c=bb;bb=a;a=t1+t2;}
                h[0]+=a;h[1]+=bb;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=hh;
            }
        }
    }
}
